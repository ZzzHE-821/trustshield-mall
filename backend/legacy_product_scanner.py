import http.server
import socketserver
import urllib.request
import urllib.parse
import json
import os
import sys
import ssl
import base64
import re
import subprocess
import importlib
import time
from datetime import datetime

APP_DIR = os.path.dirname(os.path.abspath(__file__)) if '__file__' in globals() else os.getcwd()
os.chdir(APP_DIR)

try:
    import cv2
    import numpy as np
except ImportError:
    cv2 = None
    np = None


def ensure_cv_dependencies():
    """確保 OpenCV 與 NumPy 已載入。"""
    global cv2, np
    if cv2 is not None and np is not None:
        return True
    print('⚙️ 偵測到 OpenCV / NumPy 缺失，正在自動安裝必要套件...')
    try:
        subprocess.check_call([
            sys.executable, '-m', 'pip', 'install', '--disable-pip-version-check',
            '--upgrade', 'numpy', 'opencv-python-headless'
        ])
        importlib.invalidate_caches()
        cv2 = importlib.import_module('cv2')
        np = importlib.import_module('numpy')
        print(f'✅ OpenCV {cv2.__version__} / NumPy {np.__version__} 已載入。')
        return True
    except Exception as exc:
        print(f'❌ 自動安裝影像分析套件失敗：{exc}')
        return False


ALL_FACE_NAMES = ['背面', '右側', '正面', '左側', '正頂部', '正底部']

# Note: Full standalone HTML UI is stored in backend/scanner_ui/index.html.
with open(os.path.join(APP_DIR, "scanner_ui", "index.html"), "r", encoding="utf-8") as _ui_file:
    html_content = _ui_file.read()

html_filename = "index.html"
with open(html_filename, "w", encoding="utf-8") as f:
    f.write(html_content)


def _decode_bgr_image(data_url):
    if cv2 is None or np is None or not isinstance(data_url, str) or not data_url.startswith('data:image/'):
        return None
    try:
        _, encoded = data_url.split(',', 1)
        raw = base64.b64decode(encoded)
        return cv2.imdecode(np.frombuffer(raw, dtype=np.uint8), cv2.IMREAD_COLOR)
    except Exception:
        return None


def _build_strict_human_skin_mask(bgr):
    """精準真人膚色遮罩：嚴格區分暖黃光下的白色/銀色手機機身與真人皮膚。"""
    hsv = cv2.cvtColor(bgr, cv2.COLOR_BGR2HSV)
    ycrcb = cv2.cvtColor(bgr, cv2.COLOR_BGR2YCrCb)
    b, g, r = cv2.split(bgr)
    H, S, V = cv2.split(hsv)
    Y, Cr, Cb = cv2.split(ycrcb)

    skin_mask = (
        (S >= 42) & (S <= 170) &
        (Y >= 55) & (Y <= 180) &
        (Cr >= 138) & (Cr <= 172) &
        (Cb >= 80) & (Cb <= 122) &
        (r > g) & (g > b) &
        ((r.astype(np.int16) - g.astype(np.int16)) >= 15) &
        ((r.astype(np.int16) - b.astype(np.int16)) >= 28)
    )
    return skin_mask


def _detect_pure_human_or_hair_without_product(bgr, face_name):
    """防純人像/毛髮否決閘門：只在畫面完全沒有剛性商品特徵、純拍人臉或毛髮時觸發。"""
    h, w = bgr.shape[:2]
    core = bgr[int(h * 0.16):int(h * 0.84), int(w * 0.16):int(w * 0.84)]
    gray = cv2.cvtColor(core, cv2.COLOR_BGR2GRAY)
    skin_mask = _build_strict_human_skin_mask(core)
    skin_ratio = float(np.mean(skin_mask))

    nonskin_pixels = gray[~skin_mask]
    p85_nonskin = float(np.percentile(nonskin_pixels, 85)) if nonskin_pixels.size > 30 else 50.0

    if skin_ratio >= 0.48 and p85_nonskin < 155.0:
        return True, f"🚨 非商品攔截：畫面中央為人臉/皮膚特寫 (真實膚色佔比 {int(skin_ratio*100)}%)"

    if face_name in ('右側', '左側', '正頂部', '正底部') and p85_nonskin < 118.0 and skin_ratio >= 0.12:
        return True, f"🚨 非商品攔截：畫面為毛髮/人像局部特寫 (無明亮金屬邊框結構)"

    return False, ""


def _classify_structural_style_and_extract_core(bgr, expected_style_hint=None):
    """階段一：智慧結構樣式分類與中央本體剝離器。"""
    h, w = bgr.shape[:2]
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    skin_mask = _build_strict_human_skin_mask(bgr)

    gx = np.abs(cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3))
    gy = np.abs(cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3))
    gx_clean = gx.copy()
    gy_clean = gy.copy()
    gx_clean[skin_mask] *= 0.10
    gy_clean[skin_mask] *= 0.10

    patch = max(4, min(h, w) // 16)
    corners = np.concatenate([
        gray[:patch, :patch].reshape(-1), gray[:patch, -patch:].reshape(-1),
        gray[-patch:, :patch].reshape(-1), gray[-patch:, -patch:].reshape(-1)
    ])
    bg_lum = float(np.median(corners))
    color_std = np.std(bgr.astype(np.float32), axis=2)
    is_bg = ((np.abs(gray.astype(np.float32) - bg_lum) < 11.0) & (color_std < 10.0)) | (gray < 28) | skin_mask
    fg_u8 = (~is_bg).astype(np.uint8)

    col_fg_ratio = np.mean(fg_u8[int(h * 0.12):int(h * 0.88), :], axis=0)
    row_fg_ratio = np.mean(fg_u8[:, int(w * 0.12):int(w * 0.88)], axis=1)

    valid_cols = np.where(col_fg_ratio >= max(0.22, float(np.max(col_fg_ratio)) * 0.45))[0]
    valid_rows = np.where(row_fg_ratio >= max(0.22, float(np.max(row_fg_ratio)) * 0.45))[0]

    if len(valid_cols) >= int(w * 0.06) and len(valid_rows) >= int(h * 0.06):
        bx0, bx1 = int(valid_cols[0]), int(valid_cols[-1])
        by0, by1 = int(valid_rows[0]), int(valid_rows[-1])
        body_ar = round(float(bx1 - bx0) / max(1.0, float(by1 - by0)), 2)
    else:
        bx0, bx1 = int(w * 0.20), int(w * 0.80)
        by0, by1 = int(h * 0.15), int(h * 0.85)
        body_ar = round(float(bx1 - bx0) / max(1.0, float(by1 - by0)), 2)

    if body_ar >= 1.35:
        crop = bgr[by0:by1, bx0:bx1]
        return crop, body_ar, 'HORIZ_BAR', f'水平橫框樣式(純化長寬比{body_ar})'

    if body_ar <= 0.43:
        crop = bgr[by0:by1, bx0:bx1]
        return crop, body_ar, 'VERTICAL_RAIL', f'垂直側框樣式(純化長寬比{body_ar})'

    if expected_style_hint == 'HORIZ_BAR':
        x_m0, x_m1 = int(w * 0.12), int(w * 0.88)
        ys0, ys1 = int(h * 0.22), int(h * 0.78)
        row_e = np.mean(gray[ys0:ys1, x_m0:x_m1], axis=1) * 0.55 + np.mean(gy_clean[ys0:ys1, x_m0:x_m1], axis=1) * 2.0
        r_idx = np.where(row_e >= float(np.percentile(row_e, 65)))[0]
        if len(r_idx) >= 3:
            hy0 = ys0 + int(r_idx[0])
            hy1 = ys0 + int(r_idx[-1])
            bar_h = max(int(h * 0.12), min(int(h * 0.36), hy1 - hy0 + 6))
            cy = (hy0 + hy1) // 2
            cy0, cy1 = max(0, cy - bar_h // 2), min(h, cy + bar_h // 2)
            h_dom = float(np.sum(gy_clean[cy0:cy1, x_m0:x_m1])) / max(1.0, float(np.sum(gx_clean[cy0:cy1, x_m0:x_m1])))
            if h_dom >= 0.72:
                bar_ar = round(float(x_m1 - x_m0) / max(1.0, float(cy1 - cy0)), 2)
                return bgr[cy0:cy1, x_m0:x_m1], bar_ar, 'HORIZ_BAR', f'水平橫框樣式(純化長寬比{bar_ar})'

    if expected_style_hint == 'VERTICAL_RAIL':
        y_m0, y_m1 = int(h * 0.12), int(h * 0.88)
        xs0, xs1 = int(w * 0.22), int(w * 0.78)
        col_e = np.mean(gray[y_m0:y_m1, xs0:xs1], axis=0) * 0.55 + np.mean(gx_clean[y_m0:y_m1, xs0:xs1], axis=0) * 2.0
        c_idx = np.where(col_e >= float(np.percentile(col_e, 65)))[0]
        if len(c_idx) >= 3:
            vx0 = xs0 + int(c_idx[0])
            vx1 = xs0 + int(c_idx[-1])
            rail_w = max(int(w * 0.10), min(int(w * 0.34), vx1 - vx0 + 6))
            cx = (vx0 + vx1) // 2
            cx0, cx1 = max(0, cx - rail_w // 2), min(w, cx + rail_w // 2)
            v_dom = float(np.sum(gx_clean[y_m0:y_m1, cx0:cx1])) / max(1.0, float(np.sum(gy_clean[y_m0:y_m1, cx0:cx1])))
            if v_dom >= 0.72:
                rail_ar = round(float(cx1 - cx0) / max(1.0, float(y_m1 - y_m0)), 2)
                return bgr[y_m0:y_m1, cx0:cx1], rail_ar, 'VERTICAL_RAIL', f'垂直側框樣式(純化長寬比{rail_ar})'

    crop = bgr[by0:by1, bx0:bx1]
    return crop, body_ar, 'BROAD_BODY', f'寬面主體樣式(純化長寬比{body_ar})'


def _multi_aspect_sliding_window_search(tpl_gray, target_gray, sy_list=(0.72, 0.85, 1.0, 1.15), sx_list=(0.72, 0.85, 1.0, 1.15)):
    """25 組跨長寬比 $(s_x, s_y)$ 滑動視窗檢索器。"""
    clahe = cv2.createCLAHE(clipLimit=2.2, tileGridSize=(6, 6))
    t_eq = clahe.apply(tpl_gray)
    s_eq = clahe.apply(target_gray)

    def _smooth_grad(g):
        gx = cv2.Sobel(g, cv2.CV_32F, 1, 0, ksize=3)
        gy = cv2.Sobel(g, cv2.CV_32F, 0, 1, ksize=3)
        mag = cv2.GaussianBlur(np.hypot(gx, gy), (5, 5), 0)
        p98 = float(np.percentile(mag, 98))
        if p98 > 1e-4:
            mag = np.clip(mag * (255.0 / p98), 0, 255)
        return mag.astype(np.float32)

    t_grad = _smooth_grad(t_eq)
    s_grad = _smooth_grad(s_eq)

    th0, tw0 = t_grad.shape[:2]
    sh, sw = s_grad.shape[:2]
    best_ncc = 0.0
    best_scale_str = "1.0x"
    best_match_box = (0, 0, sw, sh)

    for sy in sy_list:
        for sx in sx_list:
            th = max(12, int(round(th0 * sy)))
            tw = max(12, int(round(tw0 * sx)))
            if th >= sh - 2 or tw >= sw - 2:
                continue
            resized_t = cv2.resize(t_grad, (tw, th), interpolation=cv2.INTER_AREA)
            res = cv2.matchTemplate(s_grad, resized_t, cv2.TM_CCOEFF_NORMED)
            _, max_v, _, max_loc = cv2.minMaxLoc(res)
            if float(max_v) > best_ncc:
                best_ncc = float(max_v)
                best_scale_str = f"X:{sx:.2f}/Y:{sy:.2f}"
                best_match_box = (max_loc[0], max_loc[1], tw, th)

    return best_ncc, best_scale_str, best_match_box


def _detect_interior_back_camera_on_broad_face(broad_roi_bgr):
    """精準檢測寬面機身內部是否具有背面凸起鏡頭模組（避開外框反差）。"""
    std = cv2.resize(broad_roi_bgr, (200, 320), interpolation=cv2.INTER_AREA)
    gray = cv2.cvtColor(std, cv2.COLOR_BGR2GRAY)

    tl_inner = gray[32:135, 26:98]
    tr_inner = gray[32:135, 102:174]
    lower_inner = gray[175:275, 35:165]

    lower_med = float(np.median(lower_inner))
    if lower_med < 108.0:
        return False

    gx = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3)
    mag = np.hypot(gx, gy)

    tl_mag = float(np.mean(mag[32:135, 26:98]))
    tr_mag = max(3.0, float(np.mean(mag[32:135, 102:174])))
    lower_mag = max(3.0, float(np.mean(mag[175:275, 35:165])))

    dark_lens_pixels = int(np.count_nonzero(tl_inner < (lower_med - 32.0)))
    dark_lens_ratio = float(dark_lens_pixels) / float(tl_inner.size)

    return (tl_mag / tr_mag >= 1.42) and (tl_mag / lower_mag >= 1.35) and (dark_lens_ratio >= 0.08)


def _analyze_back_camera_spec_and_style(ref_roi_bgr, cap_roi_bgr):
    """背面鏡頭模組整體規格與樣式深度鑑識。"""
    ref_std = cv2.resize(ref_roi_bgr, (200, 320), interpolation=cv2.INTER_AREA)
    cap_std = cv2.resize(cap_roi_bgr, (200, 320), interpolation=cv2.INTER_AREA)

    ref_g = cv2.cvtColor(ref_std, cv2.COLOR_BGR2GRAY)
    cap_g = cv2.cvtColor(cap_std, cv2.COLOR_BGR2GRAY)

    gx_c = cv2.Sobel(cap_g, cv2.CV_32F, 1, 0, ksize=3)
    gy_c = cv2.Sobel(cap_g, cv2.CV_32F, 0, 1, ksize=3)
    mag_c = np.hypot(gx_c, gy_c)
    upper_energy_c = float(np.mean(mag_c[15:145, 15:130]))
    lower_energy_c = max(3.5, float(np.mean(mag_c[175:285, 25:175])))
    upper_std_c = float(np.std(cap_g[15:145, 15:130]))
    lower_std_c = max(3.0, float(np.std(cap_g[175:285, 25:175])))

    has_cap_camera = (upper_energy_c / lower_energy_c >= 1.15) or (upper_std_c / lower_std_c >= 1.18) or (upper_std_c >= 12.0)
    if not has_cap_camera:
        return (
            '背面鏡頭模組規格', 22, '1.0x', True,
            '實拍圖上半部未偵測到背面鏡頭模組（疑似誤拍平滑面或非手機背面）'
        )

    tpl_cam = ref_g[12:140, 12:115]
    search_cam = cap_g[4:175, 4:155]
    best_ncc, best_scale_str, (mx, my, mw, mh) = _multi_aspect_sliding_window_search(
        tpl_cam, search_cam,
        sy_list=(0.65, 0.78, 0.90, 1.0, 1.15),
        sx_list=(0.65, 0.78, 0.90, 1.0, 1.15)
    )

    matched_cap_cam = search_cam[my:my + mh, mx:mx + mw]
    base_lum_r = float(np.median(ref_g[175:285, 30:170]))
    base_lum_c = float(np.median(cap_g[175:285, 30:170]))

    dark_mask_r = (tpl_cam < min(100.0, base_lum_r - 28.0)).astype(np.uint8)
    dark_mask_c = (matched_cap_cam < min(100.0, base_lum_c - 28.0)).astype(np.uint8)

    def _analyze_island_style(d_mask):
        pts = cv2.findNonZero(d_mask)
        if pts is None or len(pts) < 12:
            return 0.25, '淺色/同色底座+分離圓鏡樣式'
        _, _, bw, bh = cv2.boundingRect(pts)
        fill_ratio = float(np.count_nonzero(d_mask)) / max(1.0, float(bw * bh))
        raw_ar = float(bw) / max(1.0, float(bh))
        if fill_ratio > 0.56 and raw_ar < 0.62:
            return round(fill_ratio, 2), '全黑實心直列長條島樣式'
        return round(fill_ratio, 2), '淺色/同色底座+分離圓鏡樣式'

    fill_r, style_r = _analyze_island_style(dark_mask_r)
    fill_c, style_c = _analyze_island_style(dark_mask_c)

    dark_c_aligned = cv2.resize(dark_mask_c, (dark_mask_r.shape[1], dark_mask_r.shape[0]), interpolation=cv2.INTER_NEAREST)
    dark_r_dil = cv2.dilate(dark_mask_r, np.ones((5, 5), np.uint8))
    dark_c_dil = cv2.dilate(dark_c_aligned, np.ones((5, 5), np.uint8))
    inter = float(np.count_nonzero(dark_r_dil & dark_c_dil))
    union = max(1.0, float(np.count_nonzero(dark_r_dil | dark_c_dil)))
    aligned_iou = inter / union

    style_mismatch = (style_r != style_c) or (best_ncc < 0.38 and aligned_iou < 0.35)
    spec_score = int(round(max(20.0, min(88.0, best_ncc * 55.0 + aligned_iou * 45.0))))

    detail_str = (
        f"官方[{style_r}] vs 實拍[{style_c}]｜"
        f"跨長寬比對齊({best_scale_str})後鏡頭結構相似度={int(best_ncc*100)}%, 對齊吻合度={int(aligned_iou*100)}%"
    )
    return '背面鏡頭模組規格與樣式', spec_score, best_scale_str, style_mismatch, detail_str


def _analyze_front_screen_spec_and_style(ref_roi_bgr, cap_roi_bgr, cap_has_back_cam):
    if cap_has_back_cam:
        return (
            '正面螢幕外框與前鏡規格', 20, '1.0x', True,
            '🚨 規格違規：於【3.正面】內部偵測到不對稱背面鏡頭模組（誤拿背面混充正面）'
        )

    ref_std = cv2.resize(ref_roi_bgr, (200, 320), interpolation=cv2.INTER_AREA)
    cap_std = cv2.resize(cap_roi_bgr, (200, 320), interpolation=cv2.INTER_AREA)
    ref_g = cv2.cvtColor(ref_std, cv2.COLOR_BGR2GRAY)
    cap_g = cv2.cvtColor(cap_std, cv2.COLOR_BGR2GRAY)

    cap_blur = cv2.GaussianBlur(cap_g, (5, 5), 1.4)
    screen_core = cap_blur[68:252, 48:152]

    sharp_edges = cv2.Canny(screen_core, 32, 95)
    sharp_edge_ratio = float(np.count_nonzero(sharp_edges)) / float(screen_core.size)

    left_half = screen_core[:, :52].astype(np.float32)
    right_half = cv2.flip(screen_core[:, 52:], 1).astype(np.float32)
    lr_diff = float(np.mean(np.abs(left_half - right_half)))
    panel_symmetry = max(0.0, 1.0 - lr_diff / 55.0)

    smoothness_factor = max(0.0, min(0.95, (1.0 - min(1.0, sharp_edge_ratio * 6.5)) * 0.65 + panel_symmetry * 0.35))

    edge_r = cv2.dilate(cv2.Canny(ref_g, 28, 95), np.ones((9, 9), np.uint8))
    edge_c = cv2.dilate(cv2.Canny(cap_g, 28, 95), np.ones((9, 9), np.uint8))
    border_mask = np.zeros_like(ref_g, dtype=bool)
    border_mask[:42, :] = True
    border_mask[-42:, :] = True
    border_mask[:, :36] = True
    border_mask[:, -36:] = True

    bezel_overlap = float(np.count_nonzero((edge_r > 0) & (edge_c > 0) & border_mask)) / max(1.0, float(np.count_nonzero((edge_c > 0) & border_mask)))

    spec_score = int(round(max(20.0, min(88.0, (bezel_overlap * 0.48 + smoothness_factor * 0.52) * 100.0))))
    is_mismatch = (bezel_overlap < 0.42) or (smoothness_factor < 0.48) or (spec_score < 56)

    detail_str = f"外框邊緣重疊率={int(bezel_overlap*100)}%, 抗反光玻璃面平滑度={int(smoothness_factor*100)}% (面板對稱度={int(panel_symmetry*100)}%)"
    return '正面螢幕與外框規格樣式', spec_score, '1.00x', is_mismatch, detail_str


def _trim_rail_horizontal_core(rail_bgr):
    h, w = rail_bgr.shape[:2]
    if w < 12:
        return cv2.resize(rail_bgr, (72, 240), interpolation=cv2.INTER_AREA)
    gray = cv2.cvtColor(rail_bgr, cv2.COLOR_BGR2GRAY)
    gx = np.abs(cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3))
    col_score = np.mean(gray[int(h * 0.15):int(h * 0.85), :], axis=0) * 0.65 + np.mean(gx[int(h * 0.15):int(h * 0.85), :], axis=0) * 1.5
    th = float(np.percentile(col_score, 45))
    active = np.where(col_score >= max(35.0, th))[0]
    if len(active) >= 4:
        x0, x1 = max(0, int(active[0]) - 2), min(w, int(active[-1]) + 3)
        if (x1 - x0) >= 4:
            return cv2.resize(rail_bgr[:, x0:x1], (72, 240), interpolation=cv2.INTER_AREA)
    return cv2.resize(rail_bgr, (72, 240), interpolation=cv2.INTER_AREA)


def _analyze_side_rail_spec_and_style(ref_rail_bgr, cap_rail_bgr, face_name):
    ref_std = _trim_rail_horizontal_core(ref_rail_bgr)
    cap_std = _trim_rail_horizontal_core(cap_rail_bgr)
    ref_g = cv2.cvtColor(ref_std, cv2.COLOR_BGR2GRAY)
    cap_g = cv2.cvtColor(cap_std, cv2.COLOR_BGR2GRAY)

    tpl_btn = ref_g[36:185, 12:60]
    best_ncc, best_scale_str, _ = _multi_aspect_sliding_window_search(
        tpl_btn, cap_g,
        sy_list=(0.68, 0.82, 1.0, 1.15),
        sx_list=(0.50, 0.65, 0.80, 0.95, 1.15)
    )

    prof_r = np.mean(np.abs(cv2.Sobel(ref_g[30:200, 14:58], cv2.CV_32F, 0, 1, ksize=3)) + np.abs(cv2.Sobel(ref_g[30:200, 14:58], cv2.CV_32F, 1, 0, ksize=3)) * 0.5, axis=1)
    prof_c = np.mean(np.abs(cv2.Sobel(cap_g[30:200, 14:58], cv2.CV_32F, 0, 1, ksize=3)) + np.abs(cv2.Sobel(cap_g[30:200, 14:58], cv2.CV_32F, 1, 0, ksize=3)) * 0.5, axis=1)
    prof_r = (prof_r - np.min(prof_r)) / max(1e-4, float(np.ptp(prof_r)))
    prof_c = (prof_c - np.min(prof_c)) / max(1e-4, float(np.ptp(prof_c)))

    best_wave_sim = 0.0
    for shift in range(-22, 23, 3):
        sim = 1.0 - float(np.mean(np.abs(prof_r - np.roll(prof_c, shift))))
        best_wave_sim = max(best_wave_sim, sim)

    gx_cap = np.abs(cv2.Sobel(cap_g[24:216, :], cv2.CV_32F, 1, 0, ksize=3))
    gy_cap = np.abs(cv2.Sobel(cap_g[24:216, :], cv2.CV_32F, 0, 1, ksize=3))
    vert_dom_ratio = float(np.sum(gx_cap)) / max(1.0, float(np.sum(gy_cap)))
    rail_straightness = min(0.95, max(0.0, vert_dom_ratio / 1.85))
    metal_lum_p80 = float(np.percentile(cap_g[30:210, 16:56], 80))

    spec_score = int(round(max(20.0, min(88.0, (best_wave_sim * 0.48 + max(0.0, best_ncc) * 0.32 + rail_straightness * 0.20) * 100.0))))
    is_mismatch = (metal_lum_p80 < 115.0) or (rail_straightness < 0.42) or (best_wave_sim < 0.65) or (spec_score < 56)

    btn_label = '右側開關機鍵(電源鍵)樣式' if face_name == '右側' else '左側音量鍵與動作鍵樣式'
    detail_str = (
        f"{btn_label}波形吻合度={int(best_wave_sim*100)}%, "
        f"窄框對齊({best_scale_str})結構相關度={int(best_ncc*100)}%, 剛性邊框直線度={int(rail_straightness*100)}%"
    )
    return btn_label, spec_score, best_scale_str, is_mismatch, detail_str


def _analyze_top_bottom_bar_spec_and_style(ref_bar_bgr, cap_bar_bgr, face_name):
    ref_std = cv2.resize(ref_bar_bgr, (240, 72), interpolation=cv2.INTER_AREA)
    cap_std = cv2.resize(cap_bar_bgr, (240, 72), interpolation=cv2.INTER_AREA)
    ref_g = cv2.cvtColor(ref_std, cv2.COLOR_BGR2GRAY)
    cap_g = cv2.cvtColor(cap_std, cv2.COLOR_BGR2GRAY)

    tpl_bar = ref_g[10:62, 30:210]
    best_ncc, best_scale_str, _ = _multi_aspect_sliding_window_search(
        tpl_bar, cap_g,
        sy_list=(0.68, 0.82, 1.0, 1.15),
        sx_list=(0.68, 0.82, 1.0, 1.15)
    )

    metal_p80 = float(np.percentile(cap_g[10:62, 30:210], 80))

    if face_name == '正頂部':
        spec_score = int(round(max(20.0, min(88.0, max(0.0, best_ncc) * 85.0 + 22.0))))
        is_mismatch = (metal_p80 < 115.0) or (best_ncc < 0.36) or (spec_score < 56)
        detail_str = f"水平無孔金屬頂框對齊({best_scale_str})結構相關度={int(best_ncc*100)}%, 規格吻合度={spec_score}%"
        return '頂部無孔平滑金屬框規格', spec_score, best_scale_str, is_mismatch, detail_str

    center_search = cap_g[12:60, 56:184]
    port_core_p08 = float(np.percentile(center_search, 8))
    cavity_drop = max(0.0, metal_p80 - port_core_p08)

    hole_thresh = max(40.0, metal_p80 - 32.0)
    hole_mask = (center_search < hole_thresh).astype(np.uint8) * 255
    contours, _ = cv2.findContours(hole_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    valid_holes = [cnt for cnt in contours if 8 <= cv2.contourArea(cnt) <= 1200]
    hole_cnt = len(valid_holes)

    has_valid_charging_port = (metal_p80 >= 120.0) and (cavity_drop >= 35.0) and (hole_cnt >= 1 or best_ncc >= 0.32)

    if has_valid_charging_port:
        spec_score = int(round(max(72.0, min(88.0, 48.0 + max(0.30, best_ncc) * 35.0 + min(20.0, cavity_drop * 0.12)))))
        is_mismatch = False
        detail_str = f"✅ 已偵測到中央 Type-C 充電孔深凹槽與喇叭孔 (孔洞內核反差={cavity_drop:.1f}, 孔位數={hole_cnt}, 對齊{best_scale_str}相關度={int(best_ncc*100)}%)"
    else:
        spec_score = int(round(max(18.0, min(48.0, max(0.0, best_ncc) * 65.0))))
        is_mismatch = True
        detail_str = f"未偵測到明顯充電孔凹槽 (內核反差={cavity_drop:.1f}, 對齊相關度={int(best_ncc*100)}%)"

    return '底部中央充電孔與喇叭孔規格', spec_score, best_scale_str, is_mismatch, detail_str


def _compute_aligned_hog_and_topology_scores(ref_core_bgr, cap_core_bgr, face_name):
    if face_name in ('右側', '左側'):
        ra = cv2.cvtColor(_trim_rail_horizontal_core(ref_core_bgr), cv2.COLOR_BGR2GRAY)
        rb = cv2.cvtColor(_trim_rail_horizontal_core(cap_core_bgr), cv2.COLOR_BGR2GRAY)
    else:
        std_size = (96, 160) if ref_core_bgr.shape[0] >= ref_core_bgr.shape[1] else (160, 96)
        ra = cv2.resize(cv2.cvtColor(ref_core_bgr, cv2.COLOR_BGR2GRAY), std_size, interpolation=cv2.INTER_AREA)
        rb = cv2.resize(cv2.cvtColor(cap_core_bgr, cv2.COLOR_BGR2GRAY), std_size, interpolation=cv2.INTER_AREA)

    clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(6, 6))
    ra = clahe.apply(ra)
    rb = clahe.apply(rb)

    def _hog_vec(g):
        gx = cv2.Sobel(g, cv2.CV_32F, 1, 0, ksize=3)
        gy = cv2.Sobel(g, cv2.CV_32F, 0, 1, ksize=3)
        mag, ang = cv2.cartToPolar(gx, gy, angleInDegrees=True)
        ang = np.mod(ang, 180.0)
        h_step, w_step = g.shape[0] // 4, g.shape[1] // 4
        vec = []
        for cy in range(4):
            for cx in range(4):
                hist, _ = np.histogram(
                    ang[cy * h_step:(cy + 1) * h_step, cx * w_step:(cx + 1) * w_step],
                    bins=8, range=(0.0, 180.0),
                    weights=mag[cy * h_step:(cy + 1) * h_step, cx * w_step:(cx + 1) * w_step]
                )
                vec.extend(hist)
        v = np.array(vec, dtype=np.float32)
        n = float(np.linalg.norm(v))
        return (v / n) if n > 1e-6 else v

    va, vb = _hog_vec(ra), _hog_vec(rb)
    cos_sim = float(np.dot(va, vb))
    hog_pct = int(round(max(30.0, min(92.0, (max(0.0, cos_sim) ** 0.72) * 92.0))))

    dct_a = np.abs(cv2.dct(cv2.resize(ra, (64, 64)).astype(np.float32))[:10, :10].reshape(-1)[1:])
    dct_b = np.abs(cv2.dct(cv2.resize(rb, (64, 64)).astype(np.float32))[:10, :10].reshape(-1)[1:])
    na, nb = float(np.linalg.norm(dct_a)), float(np.linalg.norm(dct_b))
    dct_cos = float(np.dot(dct_a, dct_b) / max(1e-6, na * nb))
    dct_pct = int(round(max(30.0, min(92.0, (max(0.0, dct_cos) ** 0.72) * 92.0))))
    return hog_pct, dct_pct


def _compare_color_low_weight(ref_core_bgr, cap_core_bgr, face_name):
    if face_name == '正面':
        return 85, '正面螢幕光學表面一致', 4.0

    def _core_lab(roi):
        h, w = roi.shape[:2]
        core = roi[int(h * 0.20):int(h * 0.80), int(w * 0.20):int(w * 0.80)]
        lab = cv2.cvtColor(core, cv2.COLOR_BGR2LAB).astype(np.float32)
        L_c = lab[:, :, 0]
        mask = L_c >= max(42.0, float(np.percentile(L_c, 45)))
        if int(np.count_nonzero(mask)) < 12:
            mask = np.ones(L_c.shape, dtype=bool)
        return float(np.median(L_c[mask])), float(np.median(lab[:, :, 1][mask])) - 128.0, float(np.median(lab[:, :, 2][mask])) - 128.0

    Lr, ar, br = _core_lab(ref_core_bgr)
    Lc, ac, bc = _core_lab(cap_core_bgr)
    wb_da = max(0.0, abs(ar - ac) - 7.5) * 0.50
    wb_db = max(0.0, abs(br - bc) - 16.0) * 0.45
    wb_dL = max(0.0, abs(Lr - Lc) - 25.0) * 0.20
    delta_E = round(float(np.sqrt(wb_dL ** 2 + wb_da ** 2 + wb_db ** 2)), 1)
    score = int(round(max(45.0, min(96.0, 95.0 - delta_E * 0.95))))
    return score, f'環境光補償 ΔE={delta_E}', delta_E


def analyze_six_face_images(payload):
    if cv2 is None or np is None:
        return {'status': 'ok', 'faces': {}, 'duplicate_pairs': []}

    operation_mode = payload.get('operation_mode', 'SELLER')
    category_code = payload.get('category_code', 'cell phone')
    active_faces = payload.get('face_names') or ALL_FACE_NAMES
    official_refs = payload.get('official_reference_images') or {}
    seller_refs = payload.get('seller_reference_images') or {}
    captures = payload.get('captured_images') or {}

    decoded_caps = {name: _decode_bgr_image(captures.get(name, '')) for name in active_faces if captures.get(name)}
    decoded_refs = {}
    for name in active_faces:
        ref_url = official_refs.get(name) or (seller_refs.get(name) if operation_mode == 'BUYER' else '')
        decoded_refs[name] = _decode_bgr_image(ref_url)

    duplicate_pairs = []
    present_names = list(decoded_caps.keys())
    for i, name_a in enumerate(present_names):
        for name_b in present_names[i + 1:]:
            sim = _compute_pair_similarity(decoded_caps[name_a], decoded_caps[name_b])
            if sim >= 78.0:
                duplicate_pairs.append({'face_a': name_a, 'face_b': name_b, 'similarity': sim})

    results = {}
    severe_conflict_faces = 0
    camera_topology_summary = f"共鑑識 {len(present_names)} 面"

    for face_name in present_names:
        cap_bgr = decoded_caps.get(face_name)
        ref_bgr = decoded_refs.get(face_name)

        if cap_bgr is None or ref_bgr is None:
            results[face_name] = {'usable': False, 'primary_score': 15}
            severe_conflict_faces += 1
            continue

        is_pure_human, human_veto_msg = _detect_pure_human_or_hair_without_product(cap_bgr, face_name)
        if is_pure_human:
            severe_conflict_faces += 1
            if face_name == '背面':
                camera_topology_summary = "🔴 實拍為人像/毛髮 (非商品實體)"
            results[face_name] = {
                'usable': True,
                'primary_score': 8,
                'base_score': 18,
                'bonus_total': 0,
                'penalty_total': 45,
                'viewpoint_geom_text': human_veto_msg,
                'is_viewpoint_valid': False,
                'embedding_sim_pct': 15,
                'landmark_match_pct': 12,
                'dct_struct_pct': 18,
                'color_score': 40,
                'color_detail': '偵測到人像膚色/毛髮色調',
                'best_search_scale': '1.0x',
                'extracted_feature_tag': '🚨 嚴重違規：實拍畫面為人臉皮膚或毛髮，非商品本體！',
                'component_name': f'{face_name}剛性商品驗真',
                'component_detail': '未偵測到剛性商品結構（拒絕給人像打商品分）',
                'bonus_items': [],
                'penalty_items': ['實拍畫面為人臉皮膚或毛髮紋理，非申報商品 (-45分)'],
                'is_same_product_face': False
            }
            continue

        ref_core, ref_ar, ref_style, ref_style_zh = _classify_structural_style_and_extract_core(ref_bgr, None)
        cap_core, cap_ar, cap_style, cap_style_zh = _classify_structural_style_and_extract_core(cap_bgr, expected_style_hint=ref_style)

        if category_code != 'cell phone':
            is_style_compatible = True
            viewpoint_geom_text = f"✅ 結構樣式相容：已剝離背景干擾，主體規格吻合 ({cap_style_zh})"
        else:
            is_style_compatible = (ref_style == cap_style)
            if is_style_compatible:
                viewpoint_geom_text = f"✅ 結構樣式相容：上傳圖[{ref_style_zh}] ≈ 實拍圖[{cap_style_zh}] (已排除拍攝角度與長寬差異)"
            else:
                viewpoint_geom_text = f"🚨 結構樣式嚴重不符：上傳圖為[{ref_style_zh}] ≠ 實拍圖為[{cap_style_zh}] (視角或參考圖錯誤！)"

        bonus_items, penalty_items = [], []
        bonus_total, penalty_total = 0, 0
        is_same_product_face = True

        if not is_style_compatible:
            comp_name = f'{face_name}結構樣式核驗'
            landmark_match_pct = 22
            best_scale = '1.0x'
            extracted_tag = f"🚨 視角樣式不符：上傳[{ref_style}] ≠ 實拍[{cap_style}]"
            comp_detail = "上傳圖與實拍圖並非同一結構視角（例如拿寬面照比對窄邊或頂底）"
            penalty_items.append("上傳圖片與實拍結構樣式完全不符 (-35分)")
            penalty_total += 35
            is_same_product_face = False
        elif category_code == 'cell phone' and face_name == '背面':
            comp_name, landmark_match_pct, best_scale, is_mismatch, comp_detail = _analyze_back_camera_spec_and_style(ref_core, cap_core)
            if is_mismatch:
                extracted_tag = f"🚨 鏡頭規格樣式不符 ({landmark_match_pct}%)"
                penalty_items.append("背面鏡頭模組底座樣式/排列規格與上傳照片不符 (-32分)")
                penalty_total += 32
                is_same_product_face = False
                camera_topology_summary = f"🔴 鏡頭規格樣式不符 ({landmark_match_pct}%)"
            else:
                extracted_tag = f"✅ 鏡頭規格與底座樣式吻合 ({landmark_match_pct}%)"
                bonus_items.append("跨長寬比對齊後鏡頭模組規格樣式吻合 (+5分)")
                bonus_total += 5
                camera_topology_summary = f"✅ 鏡頭規格樣式吻合 ({landmark_match_pct}%)"
        elif category_code == 'cell phone' and face_name == '正面':
            cap_has_back_cam = _detect_interior_back_camera_on_broad_face(cap_core)
            comp_name, landmark_match_pct, best_scale, is_mismatch, comp_detail = _analyze_front_screen_spec_and_style(ref_core, cap_core, cap_has_back_cam)
            if is_mismatch:
                extracted_tag = f"🚨 正面外框或光學表面不符 ({landmark_match_pct}%)"
                penalty_items.append("正面外框或螢幕表面結構不符 (-28分)")
                penalty_total += 28
                is_same_product_face = False
            else:
                extracted_tag = f"✅ 正面外框與螢幕規格吻合 ({landmark_match_pct}%)"
                bonus_items.append("正面圓角外框與光學表面規格吻合 (+5分)")
                bonus_total += 5
        elif category_code == 'cell phone' and face_name in ('右側', '左側'):
            comp_name, landmark_match_pct, best_scale, is_mismatch, comp_detail = _analyze_side_rail_spec_and_style(ref_core, cap_core, face_name)
            if is_mismatch:
                extracted_tag = f"🚨 側面金屬窄框與按鍵結構不符 ({landmark_match_pct}%)"
                penalty_items.append(f"未偵測到清晰的{comp_name}與金屬窄框 (-28分)")
                penalty_total += 28
                is_same_product_face = False
            else:
                extracted_tag = f"✅ {comp_name}吻合 ({landmark_match_pct}%)"
                bonus_items.append(f"{comp_name}與金屬窄框規格吻合 (+5分)")
                bonus_total += 5
        elif category_code == 'cell phone' and face_name in ('正頂部', '正底部'):
            comp_name, landmark_match_pct, best_scale, is_mismatch, comp_detail = _analyze_top_bottom_bar_spec_and_style(ref_core, cap_core, face_name)
            if is_mismatch:
                extracted_tag = f"🚨 {comp_name}結構不符 ({landmark_match_pct}%)"
                penalty_items.append(f"未偵測到相符之{comp_name} (-30分)")
                penalty_total += 30
                is_same_product_face = False
            else:
                extracted_tag = f"✅ {comp_name}吻合 ({landmark_match_pct}%)"
                bonus_items.append(f"{comp_name}配置樣式吻合 (+5分)")
                bonus_total += 5
        else:
            rg = cv2.cvtColor(cv2.resize(ref_core, (180, 240)), cv2.COLOR_BGR2GRAY)
            cg = cv2.cvtColor(cv2.resize(cap_core, (180, 240)), cv2.COLOR_BGR2GRAY)
            ncc_v, best_scale, _ = _multi_aspect_sliding_window_search(rg[20:220, 20:160], cg)
            comp_name = f'{face_name}整體規格與樣式'
            landmark_match_pct = int(round(max(20.0, min(90.0, max(0.0, ncc_v) * 95.0))))
            if landmark_match_pct >= 62:
                extracted_tag = f"✅ 整體規格與樣式吻合 ({landmark_match_pct}%)"
                comp_detail = f"跨長寬比 ({best_scale}) 檢索出相同產品樣式與圖案結構"
                bonus_items.append(f"跨尺度檢索命中{comp_name} (+5分)")
                bonus_total += 5
            else:
                extracted_tag = f"🚨 產品樣式差異過大 ({landmark_match_pct}%)"
                comp_detail = "跨長寬比搜尋未發現相符之產品樣式"
                penalty_items.append("產品樣式與上傳參考圖不符 (-28分)")
                penalty_total += 28
                is_same_product_face = False

        embedding_sim_pct, dct_struct_pct = _compute_aligned_hog_and_topology_scores(ref_core, cap_core, face_name)
        color_score, color_detail, delta_E = _compare_color_low_weight(ref_core, cap_core, face_name)

        if is_style_compatible and is_same_product_face:
            if embedding_sim_pct >= 72 and dct_struct_pct >= 72:
                bonus_items.append("HOG 向量與頻域拓撲結構一致 (+3分)")
                bonus_total += 3

        if delta_E > 35.0:
            c_pen = min(4, int(round((delta_E - 35.0) * 0.25)))
            if c_pen > 0:
                penalty_items.append(f"色系差異微調 (ΔE={delta_E}, -{c_pen}分)")
                penalty_total += c_pen

        base_score = int(round(
            landmark_match_pct * 0.45 +
            embedding_sim_pct * 0.32 +
            dct_struct_pct * 0.18 +
            color_score * 0.05
        ))
        final_score = max(8, min(92, base_score + min(8, bonus_total) - penalty_total))

        if not is_same_product_face:
            final_score = min(final_score, 35)
            severe_conflict_faces += 1
        elif final_score < 60:
            severe_conflict_faces += 1

        results[face_name] = {
            'usable': True,
            'primary_score': final_score,
            'base_score': base_score,
            'bonus_total': bonus_total,
            'penalty_total': penalty_total,
            'viewpoint_geom_text': viewpoint_geom_text,
            'is_viewpoint_valid': is_style_compatible,
            'embedding_sim_pct': embedding_sim_pct,
            'landmark_match_pct': landmark_match_pct,
            'dct_struct_pct': dct_struct_pct,
            'color_score': color_score,
            'color_detail': color_detail,
            'best_search_scale': best_scale,
            'extracted_feature_tag': extracted_tag,
            'component_name': comp_name,
            'component_detail': comp_detail,
            'bonus_items': bonus_items,
            'penalty_items': penalty_items,
            'is_same_product_face': is_same_product_face
        }

    total_n = len(present_names)
    same_product_verdict = (severe_conflict_faces <= 1) and (len(duplicate_pairs) == 0)
    stage2_global_summary = (
        f"深度以圖搜圖完成：共檢驗 {total_n} 面，其中 {total_n - severe_conflict_faces}/{total_n} 面通過剛性商品驗真與規格樣式比對。"
    )

    return {
        'status': 'ok',
        'faces': results,
        'duplicate_pairs': duplicate_pairs,
        'same_product_verdict': same_product_verdict,
        'camera_topology_summary': camera_topology_summary,
        'stage2_global_summary': stage2_global_summary
    }


def _compute_pair_similarity(bgr_a, bgr_b):
    gray_a = cv2.cvtColor(bgr_a, cv2.COLOR_BGR2GRAY)
    gray_b = cv2.cvtColor(bgr_b, cv2.COLOR_BGR2GRAY)
    a64 = cv2.resize(gray_a, (64, 64), interpolation=cv2.INTER_AREA).astype(np.float32)
    b64 = cv2.resize(gray_b, (64, 64), interpolation=cv2.INTER_AREA).astype(np.float32)

    ux, uy = float(a64.mean()), float(b64.mean())
    vx, vy = float(a64.var()), float(b64.var())
    cov = float(((a64 - ux) * (b64 - uy)).mean())
    c1, c2 = (0.01 * 255) ** 2, (0.03 * 255) ** 2
    ssim = max(0.0, min(1.0, ((2 * ux * uy + c1) * (2 * cov + c2)) / max(1e-6, (ux * ux + uy * uy + c1) * (vx + vy + c2))))

    mad = float(np.mean(np.abs(a64 - b64)))
    mad_sim = max(0.0, min(1.0, 1.0 - mad / 42.0))
    return round((ssim * 0.55 + mad_sim * 0.45) * 100, 1)


def check_capture_view_uniqueness(payload):
    if cv2 is None or np is None:
        return {'status': 'ok', 'duplicate': False}
    captures = payload.get('captured_images') or {}
    cand_bgr = _decode_bgr_image(payload.get('candidate_image') or '')
    if cand_bgr is None:
        return {'status': 'ok', 'duplicate': False}

    for past_name, past_url in captures.items():
        past_bgr = _decode_bgr_image(past_url)
        if past_bgr is None:
            continue
        sim_pct = _compute_pair_similarity(cand_bgr, past_bgr)
        if sim_pct >= 76.0:
            return {
                'status': 'ok',
                'duplicate': True,
                'duplicate_with': past_name,
                'similarity_pct': sim_pct
            }
    return {'status': 'ok', 'duplicate': False}


class AntiCounterfeitServerHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        sys.stdout.write("%s - - [%s] %s\n" % (self.address_string(), self.log_date_time_string(), format % args))

    def _send_json(self, data, status=200):
        body = json.dumps(data, ensure_ascii=False).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == '/api/health':
            self._send_json({
                'status': 'ok',
                'opencv': cv2 is not None,
                'numpy': np is not None,
                'opencv_version': getattr(cv2, '__version__', None),
                'numpy_version': getattr(np, '__version__', None)
            })
        elif self.path == '/api/get_seller_baseline':
            report_file = os.path.join(APP_DIR, "scan_report.json")
            if os.path.exists(report_file):
                try:
                    with open(report_file, "r", encoding="utf-8") as rf:
                        data = json.load(rf)
                        data["is_fallback_demo"] = False
                        self._send_json(data)
                        return
                except Exception:
                    pass
            self._send_json({"is_fallback_demo": True})
        elif self.path == '/api/list_seller_reports':
            report_dir = os.path.join(APP_DIR, 'seller_reports')
            os.makedirs(report_dir, exist_ok=True)
            items = []
            for fn in sorted(os.listdir(report_dir), reverse=True)[:15]:
                if not fn.endswith('.json'):
                    continue
                try:
                    with open(os.path.join(report_dir, fn), 'r', encoding='utf-8') as rf:
                        rep = json.load(rf)
                    pinfo = rep.get('product_info') or {}
                    items.append({
                        'transaction_id': rep.get('transaction_id') or os.path.splitext(fn)[0],
                        'model': pinfo.get('declared_model') or '商品',
                        'saved_at': rep.get('completed_timestamp', '')[:16].replace('T', ' '),
                        'ready': True
                    })
                except Exception:
                    continue
            self._send_json({'status': 'ok', 'reports': items})
        elif self.path.startswith('/api/get_seller_report?'):
            q = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            tx_id = re.sub(r'[^A-Za-z0-9_-]', '_', q.get('transaction_id', [''])[0])[:100]
            p = os.path.join(APP_DIR, 'seller_reports', tx_id + '.json')
            if os.path.isfile(p):
                with open(p, 'r', encoding='utf-8') as rf:
                    self._send_json({'status': 'ok', 'report': json.load(rf)})
            else:
                self._send_json({'status': 'error', 'error': '找不到該筆報告'}, 404)
        else:
            super().do_GET()

    def do_POST(self):
        content_length = int(self.headers.get('Content-Length', '0'))
        post_data = self.rfile.read(content_length).decode('utf-8') if content_length > 0 else '{}'
        req_json = json.loads(post_data.lstrip('\ufeff'))

        if self.path == '/api/check_face_uniqueness':
            self._send_json(check_capture_view_uniqueness(req_json))
        elif self.path == '/api/analyze_six_face_match':
            self._send_json(analyze_six_face_images(req_json))
        elif self.path == '/api/save_scan':
            report_file = os.path.join(APP_DIR, 'scan_report.json')
            with open(report_file, 'w', encoding='utf-8') as rf:
                json.dump(req_json, rf, ensure_ascii=False, indent=2)
            report_dir = os.path.join(APP_DIR, 'seller_reports')
            os.makedirs(report_dir, exist_ok=True)
            tx_id = re.sub(r'[^A-Za-z0-9_-]', '_', str(req_json.get('transaction_id') or f"TX_{int(time.time())}"))[:100]
            with open(os.path.join(report_dir, tx_id + '.json'), 'w', encoding='utf-8') as rf:
                json.dump(req_json, rf, ensure_ascii=False)
            self._send_json({"status": "ok", "saved_file": "scan_report.json"})
        elif self.path == '/api/verify_buyer_scan':
            buyer_file = os.path.join(APP_DIR, 'buyer_verification_report.json')
            with open(buyer_file, 'w', encoding='utf-8') as rf:
                json.dump(req_json, rf, ensure_ascii=False, indent=2)
            self._send_json({"status": "ok", "saved_file": "buyer_verification_report.json"})
        else:
            self.send_error(404)


if __name__ == "__main__":
    ensure_cv_dependencies()
    socketserver.TCPServer.allow_reuse_address = True
    httpd = None
    PORT = 8000
    for port in range(8000, 8100):
        try:
            httpd = socketserver.ThreadingTCPServer(("127.0.0.1", port), AntiCounterfeitServerHandler)
            PORT = port
            break
        except OSError:
            continue

    print("=" * 70)
    print(f"🟢 [針對 2.右側窄框水平對齊 與 3.正面抗反光平滑度 精準修正版] ({html_filename}) 已建立！")
    print(f"🚀 伺服器啟動成功！ 👉 請打開瀏覽器輸入: http://localhost:{PORT}")
    print("=" * 70)

    with httpd:
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\n伺服器已關閉。")
