"""
TrustShield Mall Multimodal Walkthrough Video & Storyboard Generator
Generates 3 HD 720p (1280x720, 20fps, 24s) simulation MP4 videos:
  1. seller_walkthrough_demo.mp4  (賣家視角完整操作模擬)
  2. buyer_walkthrough_demo.mp4   (買家視角完整操作模擬)
  3. admin_backend_showcase.mp4   (管理後台與 FastAPI 架構展示)
Plus 3 crisp 2x3 keyframe storyboard PNGs for visual inspection.
"""
import math
import os
import shutil
import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

W, H = 1280, 720
FPS = 12
SCENE_SEC = 4
FRAMES_PER_SCENE = FPS * SCENE_SEC  # 48 frames per scene, 6 scenes = 288 frames = 24s

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPT_DIR)
OUT_DIR = os.path.join(PROJECT_ROOT, 'demo_videos')
ARTIFACT_DIR = r'C:\Users\zzzhe\.gemini\antigravity\brain\6492c092-1f92-437d-af03-90e8355be7f2'
os.makedirs(OUT_DIR, exist_ok=True)
os.makedirs(ARTIFACT_DIR, exist_ok=True)

FONT_BOLD = r'C:\Windows\Fonts\msjhbd.ttc'
FONT_REG = r'C:\Windows\Fonts\msjh.ttc'


def load_font(size: int, bold: bool = False):
    path = FONT_BOLD if (bold and os.path.exists(FONT_BOLD)) else FONT_REG
    try:
        return ImageFont.truetype(path, size)
    except Exception:
        return ImageFont.load_default()


F_TITLE = load_font(28, True)
F_H2 = load_font(22, True)
F_BODY = load_font(17, False)
F_BODY_B = load_font(17, True)
F_SMALL = load_font(14, False)
F_SMALL_B = load_font(14, True)
F_SUB = load_font(21, True)
F_BIG = load_font(42, True)

C_BG = (244, 247, 251)
C_DARK = (15, 23, 42)
C_DARK2 = (30, 41, 59)
C_CARD = (255, 255, 255)
C_BORDER = (203, 213, 225)
C_SKY = (2, 132, 199)
C_SKY_BG = (224, 242, 254)
C_GREEN = (5, 150, 105)
C_GREEN_BG = (209, 250, 229)
C_AMBER = (217, 119, 6)
C_AMBER_BG = (254, 243, 199)
C_ROSE = (225, 29, 72)
C_ROSE_BG = (255, 228, 230)
C_INDIGO = (79, 70, 229)
C_INDIGO_BG = (224, 231, 255)
C_TEXT = (15, 23, 42)
C_MUTED = (71, 85, 105)


def ease_out(t: float) -> float:
    t = max(0.0, min(1.0, t))
    return 1 - (1 - t) ** 3


def draw_rrect(draw: ImageDraw.ImageDraw, xy, r=14, fill=None, outline=None, width=2):
    draw.rounded_rectangle(xy, radius=r, fill=fill, outline=outline, width=width)


def draw_pill(draw: ImageDraw.ImageDraw, x: int, y: int, text: str, bg, fg, font=F_SMALL_B, px=12, py=5):
    bbox = draw.textbbox((0, 0), text, font=font)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    w = tw + px * 2
    h = th + py * 2 + 2
    draw_rrect(draw, (x, y, x + w, y + h), r=h // 2, fill=bg, outline=None, width=0)
    draw.text((x + px, y + py - 1), text, font=font, fill=fg)
    return w


def draw_progress_bar(draw: ImageDraw.ImageDraw, x: int, y: int, w: int, h: int, pct: float, fill_col=C_SKY, bg_col=(226, 232, 240)):
    draw_rrect(draw, (x, y, x + w, y + h), r=h // 2, fill=bg_col, width=0)
    fw = max(h, int(w * max(0.0, min(1.0, pct))))
    if pct > 0.01:
        draw_rrect(draw, (x, y, x + fw, y + h), r=h // 2, fill=fill_col, width=0)


def draw_chrome(draw: ImageDraw.ImageDraw, role_label: str, role_col, active_stage: str, scene_idx: int, total_scenes: int):
    # Top Navbar
    draw.rectangle((0, 0, W, 68), fill=C_DARK)
    draw_rrect(draw, (24, 15, 62, 53), r=10, fill=C_SKY, width=0)
    draw.text((34, 21), "盾", font=F_H2, fill=(255, 255, 255))
    draw.text((74, 14), "TrustShield Mall 盾信電商", font=F_H2, fill=(255, 255, 255))
    draw.text((74, 42), active_stage, font=F_SMALL, fill=(148, 163, 184))

    draw_pill(draw, 840, 20, role_label, role_col, (255, 255, 255), F_SMALL_B, px=16, py=6)
    draw_pill(draw, 1085, 20, f"步驟 {scene_idx + 1} / {total_scenes}", C_DARK2, (203, 213, 225), F_SMALL_B, px=14, py=6)

    # Top timeline progress bar
    for i in range(total_scenes):
        sx = 24 + i * 206
        col = C_SKY if i < scene_idx else ((56, 189, 248) if i == scene_idx else (51, 65, 85))
        draw_rrect(draw, (sx, 62, sx + 198, 66), r=2, fill=col, width=0)


def draw_subtitle(draw: ImageDraw.ImageDraw, subtitle: str, badge_text: str):
    draw.rectangle((0, H - 72, W, H), fill=(10, 15, 30))
    draw.line((0, H - 72, W, H - 72), fill=(56, 189, 248), width=2)
    bw = draw_pill(draw, 24, H - 52, badge_text, C_SKY, (255, 255, 255), F_SMALL_B, px=14, py=6)
    draw.text((24 + bw + 16, H - 51), subtitle, font=F_SUB, fill=(248, 250, 252))


def draw_cursor(draw: ImageDraw.ImageDraw, x: float, y: float, clicking: bool = False):
    xi, yi = int(x), int(y)
    if clicking:
        draw.ellipse((xi - 18, yi - 18, xi + 18, yi + 18), outline=(56, 189, 248), width=3)
    pts = [(xi, yi), (xi, yi + 24), (xi + 7, yi + 18), (xi + 13, yi + 28), (xi + 17, yi + 26), (xi + 11, yi + 16), (xi + 19, yi + 16)]
    draw.polygon(pts, fill=(255, 255, 255), outline=(15, 23, 42))


# ---------------------------------------------------------------------------
# SELLER WALKTHROUGH SCENES (6 scenes)
# ---------------------------------------------------------------------------
def render_seller_scene(s_idx: int, p: float) -> Image.Image:
    img = Image.new('RGB', (W, H), C_BG)
    d = ImageDraw.Draw(img)
    e = ease_out(p)

    stages = [
        "第一階段：賣家註冊雙重 KYC 與前置活體辨識",
        "第一階段：高壁壘沙盒進度條 ＋ 供應鏈溯源憑證 OCR",
        "第二階段：APP 專屬防偽相機（封鎖相簿＋摩爾紋/陀螺儀/GPS）",
        "第二階段：Product Face ID 6 面鑑識 ＋ 內部全店 NLP 稽核",
        "第四階段：物流「已送達」24h 極速撥款 ＋ 日均 3 倍上限防禦",
        "第四階段：開箱異常即時警示 ＋ 72 小時黃燈舉證申訴",
    ]
    subs = [
        ("第一階段・入駐", "賣家註冊強制填統編、上傳營業登記與身分證並完成活體驗證，建立 60 分藍燈沙盒檔案"),
        ("第一階段・溯源", "賣家後台追蹤 50 筆/十萬/30 天畢業進度，上傳 BSMI / SGS / Google Maps 憑證加分"),
        ("第二階段・防偽", "APP 強制即時實拍（封鎖相簿），同步檢驗摩爾紋、陀螺儀與 GPS 浮水印後加密封存"),
        ("第二階段・鑑識", "標準品完成 6 面 Product Face ID（89分>=60）上架，內部 NLP 全店掃描 0 霸王條款"),
        ("第四階段・撥款", "物流狀態轉「已送達」滿 24h 無退貨，立即撥款 80%~90% 並推播錢包極速入帳通知"),
        ("第四階段・救濟", "若買家開箱比對異常，後台立即亮警示並凍結款項；降黃燈啟動 72h 舉證申訴"),
    ]

    draw_chrome(d, "賣家視角模擬", C_GREEN, stages[s_idx], s_idx, 6)

    if s_idx == 0:
        draw_rrect(d, (40, 92, 620, 626), r=18, fill=C_CARD, outline=C_BORDER)
        d.text((66, 114), "雙重 KYC 與活體辨識註冊閘道", font=F_H2, fill=C_TEXT)
        d.text((66, 146), "通過下方所有項目才建立賣家 60 分初始檔案", font=F_SMALL, fill=C_MUTED)
        fields = [
            ("賣場名稱", "山霧職人手沖器皿", True),
            ("8 碼統一編號 *", "82940112（防冒用綁定）", True),
            ("營業登記證明 *", "[OK] 已上傳 biz_license_2026.jpg", p > 0.25),
            ("負責人身分證 *", "[OK] 已上傳 owner_id_front.jpg", p > 0.45),
            ("活體隨機碼驗證 *", "[OK] 前置鏡頭擷取 CODE: 4829", p > 0.65),
        ]
        for i, (k, v, ok) in enumerate(fields):
            fy = 185 + i * 74
            draw_rrect(d, (66, fy, 594, fy + 60), r=12, fill=C_GREEN_BG if ok else (248, 250, 252), outline=C_GREEN if ok else C_BORDER)
            d.text((82, fy + 10), k, font=F_SMALL_B, fill=C_MUTED)
            d.text((82, fy + 32), v if ok else "上傳驗證中...", font=F_BODY_B, fill=C_GREEN if ok else C_TEXT)

        draw_rrect(d, (650, 92, 1240, 626), r=18, fill=C_DARK, outline=(56, 189, 248))
        d.text((680, 116), "前置鏡頭活體動作採樣畫面", font=F_H2, fill=(56, 189, 248))
        draw_rrect(d, (690, 166, 1200, 440), r=14, fill=(10, 15, 28), outline=(52, 211, 153))
        d.ellipse((875, 200, 1015, 345), outline=(56, 189, 248), width=3)
        d.text((885, 260), "人臉活體對準框", font=F_SMALL_B, fill=(56, 189, 248))
        d.text((710, 405), f"eKYC LIVE | CODE:4829 | { 'VERIFIED' if p > 0.65 else 'SCANNING...' }", font=F_SMALL_B, fill=(52, 211, 153))
        draw_rrect(d, (690, 466, 1200, 596), r=14, fill=C_DARK2, outline=(56, 189, 248))
        d.text((714, 484), "藍燈沙盒初始權限建檔", font=F_BODY_B, fill=(255, 255, 255))
        d.text((714, 514), "• 預設信用：60 分（[藍燈] 藍燈沙盒）", font=F_SMALL, fill=(203, 213, 225))
        d.text((714, 538), "• 強制規則：T+15 鑑賞期滿撥款＋平台無條件退貨", font=F_SMALL, fill=(125, 211, 252))
        d.text((714, 562), "• 商品上架權限：" + ("已解鎖！" if p > 0.75 else "等待驗證完成"), font=F_SMALL_B, fill=(52, 211, 153) if p > 0.75 else (251, 191, 36))
        draw_cursor(d, 350 + e * 560, 480 - e * 100, clicking=(0.62 < p < 0.72))

    elif s_idx == 1:
        # Sandbox progress bars + Source cert OCR
        draw_rrect(d, (40, 92, 620, 626), r=18, fill=C_CARD, outline=C_BORDER)
        d.text((66, 114), "[藍燈] 高壁壘沙盒畢業進度條", font=F_H2, fill=C_TEXT)
        draw_pill(d, 430, 112, "進行中・T+15 託管", C_SKY_BG, C_SKY)
        bars = [
            ("無爭議累計訂單", f"{int(38 + e * 12)} / 50 筆", min(1.0, (38 + e * 12) / 50.0)),
            ("累積實質營業額", f"NT$ {int(84000 + e * 18500):,} / 100,000", min(1.0, (84000 + e * 18500) / 100000.0)),
            ("帳號註冊年資", f"{int(24 + e * 6)} / 30 天", min(1.0, (24 + e * 6) / 30.0)),
        ]
        for i, (label, val, ratio) in enumerate(bars):
            by = 178 + i * 105
            d.text((66, by), label, font=F_BODY_B, fill=C_TEXT)
            d.text((390, by), val, font=F_BODY_B, fill=C_SKY)
            draw_progress_bar(d, 66, by + 34, 520, 22, ratio, C_GREEN if ratio >= 1.0 else C_SKY)
        draw_rrect(d, (66, 510, 586, 598), r=12, fill=C_GREEN_BG if e > 0.85 else C_SKY_BG, outline=C_GREEN if e > 0.85 else C_SKY)
        d.text((86, 528), "達標自動轉為 [綠燈] 綠燈並解鎖 80% 極速撥款" if e > 0.85 else "三項全達標後系統自動畢業轉為 [綠燈] 綠燈", font=F_BODY_B, fill=C_TEXT)
        d.text((86, 558), "當前分數：60 → 75 分（已通過源頭憑證驗證）", font=F_SMALL, fill=C_MUTED)

        draw_rrect(d, (650, 92, 1240, 626), r=18, fill=C_CARD, outline=C_BORDER)
        d.text((676, 114), "供應鏈溯源憑證與 OCR 比對（+10 / +5 分）", font=F_H2, fill=C_TEXT)
        certs = [
            ("BSMI 標檢局字軌", "R31029", "經濟部系統＋統編交叉比對通過", "+10 分 [OK]"),
            ("SGS 檢驗報告", "TW-2026-99201", "Vision OCR 效期與印鑑通過", "+10 分 [OK]"),
            ("Google Maps 店面", "maps.google.com/place/...", "實體定位路徑驗證通過", "+5 分 [OK]"),
            ("原廠品牌授權書", "AUTH-2026-APPLE", "人工審核防 P 圖佇列通過", "+10 分 [OK]"),
        ]
        for i, (ct, num, desc, badge) in enumerate(certs):
            cy = 166 + i * 105
            active = p > (i * 0.2)
            draw_rrect(d, (676, cy, 1212, cy + 88), r=12, fill=C_GREEN_BG if active else (248, 250, 252), outline=C_GREEN if active else C_BORDER)
            d.text((696, cy + 12), f"{ct}（{num}）", font=F_BODY_B, fill=C_TEXT)
            d.text((696, cy + 44), desc, font=F_SMALL, fill=C_MUTED)
            draw_pill(d, 1085, cy + 26, badge, C_GREEN if active else C_AMBER_BG, (255, 255, 255) if active else C_AMBER)
        draw_cursor(d, 1050, 200 + e * 240, clicking=(0.55 < p < 0.65))

    elif s_idx == 2:
        # Phase 2 AntiSpoofCameraCapture + Forensic Vault
        draw_rrect(d, (40, 92, 1240, 626), r=18, fill=C_DARK, outline=(56, 189, 248))
        d.text((70, 114), "APP 專屬防偽實拍相機（已強制封鎖「從相簿上傳檔案」）", font=F_H2, fill=(125, 211, 252))
        draw_pill(d, 870, 112, "[封鎖] 禁止選取相簿圖片", C_ROSE, (255, 255, 255))
        draw_pill(d, 1060, 112, "GPS＋摩爾紋＋陀螺儀", C_GREEN, (255, 255, 255))

        # Live camera viewport
        draw_rrect(d, (70, 166, 680, 520), r=14, fill=(6, 10, 20), outline=(52, 211, 153), width=3)
        d.text((92, 184), "● REC LIVE CAMERA STREAM", font=F_SMALL_B, fill=(244, 63, 94))
        # Product silhouette + scan line
        draw_rrect(d, (265, 225, 485, 445), r=20, fill=(30, 41, 59), outline=(56, 189, 248), width=3)
        d.text((322, 318), "iPhone 15 實拍", font=F_BODY_B, fill=(255, 255, 255))
        scan_y = 225 + int(220 * ((p * 2) % 1.0))
        d.line((255, scan_y, 495, scan_y), fill=(52, 211, 153), width=3)
        # Watermark bar inside camera
        d.rectangle((72, 470, 678, 518), fill=(15, 23, 42))
        d.text((88, 476), "TRUSTSHIELD LIVE | GPS 25.0330°N, 121.5654°E | 2026-12-06T15:25Z", font=F_SMALL, fill=(56, 189, 248))
        d.text((88, 496), f"MOIRE: PASS (0.{int(18 + 6 * math.sin(p * 6)):02d}) | GYRO: α{int(142 + e*15)}° β{int(18 + e*5)}°", font=F_SMALL_B, fill=(52, 211, 153))

        # Right telemetry + non-standard flow
        draw_rrect(d, (710, 166, 1210, 390), r=14, fill=C_DARK2, outline=(71, 85, 105))
        d.text((735, 184), "防翻拍遙測與後端加密基準封存", font=F_BODY_B, fill=(255, 255, 255))
        telem = [
            ("摩爾紋干擾能量值", f"0.{int(18 + 4 * math.sin(p*6))} < 0.62 門檻（非螢幕翻拍）", (52, 211, 153)),
            ("陀螺儀三軸動態變化", f"Δ={round(4.2 + e * 6.5, 1)}° 實體手持確認", (52, 211, 153)),
            ("後端 Vault 鎖定", "HMAC-SHA256: 7f8a92c4...e910", (125, 211, 252)),
        ]
        for i, (tk, tv, tc) in enumerate(telem):
            ty = 228 + i * 50
            d.text((735, ty), tk, font=F_SMALL, fill=(148, 163, 184))
            d.text((925, ty), tv, font=F_SMALL_B, fill=tc)

        draw_rrect(d, (710, 412, 1210, 596), r=14, fill=(17, 24, 39), outline=(251, 191, 36))
        d.text((735, 430), "若標記為「手作原創 / 二手非標準品」自動切換專屬流程", font=F_BODY_B, fill=(251, 191, 36))
        for i, v in enumerate(["1. 整體外觀實拍", "2. 職人印記/序號", "3. 瑕疵痕跡實拍"]):
            vx = 735 + i * 156
            done = p > (0.2 + i * 0.25)
            draw_rrect(d, (vx, 470, vx + 146, 566), r=10, fill=(20, 83, 45) if done else (30, 41, 59), outline=(52, 211, 153) if done else (71, 85, 105))
            d.text((vx + 10, 488), v, font=F_SMALL_B, fill=(255, 255, 255))
            d.text((vx + 10, 526), "[OK] 已封存" if done else "等待拍攝", font=F_SMALL, fill=(134, 239, 172) if done else (148, 163, 184))
        draw_cursor(d, 380 + e * 480, 495 - e * 30, clicking=(0.7 < p < 0.8))

    elif s_idx == 3:
        # Product Face ID 6-face + Internal NLP Store Audit
        draw_rrect(d, (40, 92, 620, 626), r=18, fill=C_CARD, outline=C_BORDER)
        d.text((66, 114), "Product Face ID 6 面 OpenCV 鑑識建檔", font=F_H2, fill=C_TEXT)
        score = int(62 + e * 27)
        d.text((66, 154), f"綜合吻合度實測：{score} 分（門檻 >= 60 分）", font=F_BODY_B, fill=C_GREEN)
        faces = [("正面", 91), ("背面雙鏡頭", 93), ("左側鍵", 86), ("右側電源", 88), ("頂部", 85), ("底部 Type-C", 90)]
        for i, (fn, sc) in enumerate(faces):
            col_i, row_i = i % 3, i // 3
            fx, fy = 66 + col_i * 176, 198 + row_i * 150
            ok = p > i * 0.14
            draw_rrect(d, (fx, fy, fx + 162, fy + 134), r=12, fill=C_GREEN_BG if ok else (248, 250, 252), outline=C_GREEN if ok else C_BORDER)
            d.text((fx + 14, fy + 14), fn, font=F_BODY_B, fill=C_TEXT)
            d.text((fx + 14, fy + 54), f"{sc}%" if ok else "掃描中", font=F_H2, fill=C_GREEN if ok else C_MUTED)
            d.text((fx + 14, fy + 96), "[OK] SIFT/ORB 吻合" if ok else "對齊基準圖...", font=F_SMALL, fill=C_MUTED)
        draw_rrect(d, (66, 514, 590, 598), r=12, fill=C_GREEN_BG, outline=C_GREEN)
        d.text((88, 534), "[OK] 達成 89 分通過門檻，商品已正式上架且計入 10% 信用分！", font=F_BODY_B, fill=C_GREEN)

        draw_rrect(d, (650, 92, 1240, 626), r=18, fill=C_CARD, outline=C_BORDER)
        d.text((676, 114), "內部全店 NLP 合規定期掃描（條款／圖文／客服）", font=F_H2, fill=C_TEXT)
        scans = [
            ("退換貨條款補充區", "無違規霸王字眼", True),
            ("全上架商品圖文描述（7 件）", "未含特價不退／私下匯款", True),
            ("客服與退貨溝通紀錄（14 則）", "合規指導退貨流程", True),
            ("模擬試填「特價品不退換」攔截 test", "[!] 偵測違規條款・觸發警告", False),
        ]
        for i, (src, detail, clean) in enumerate(scans):
            sy = 172 + i * 102
            draw_rrect(d, (676, sy, 1212, sy + 86), r=12, fill=C_GREEN_BG if clean else C_ROSE_BG, outline=C_GREEN if clean else C_ROSE)
            d.text((696, sy + 14), src, font=F_BODY_B, fill=C_TEXT)
            d.text((696, sy + 46), detail, font=F_SMALL, fill=C_GREEN if clean else C_ROSE)
        draw_cursor(d, 950, 480 - e * 120, clicking=(0.5 < p < 0.6))

    elif s_idx == 4:
        # Phase 4 Rolling Reserve + Delivered webhook + 3x daily cap + Wallet notification
        draw_rrect(d, (40, 92, 620, 626), r=18, fill=C_CARD, outline=C_BORDER)
        d.text((66, 114), "物流「已送達」＋ 24h 動態圈存極速撥款", font=F_H2, fill=C_TEXT)
        steps = [
            ("1. 物流 API 事件", "狀態轉為「📬 已送達」", C_SKY_BG, C_SKY),
            ("2. 滿 24h 無退貨檢查", "買家未發起退貨／開箱正常", C_GREEN_BG, C_GREEN),
            ("3. 套用日均 3 倍上限", "90天日均 NT$18,500 × 3 = 上限 NT$55,500", C_INDIGO_BG, C_INDIGO),
            ("4. 超過上限保護", "溢額強制轉回常規 T+15 結算防捲款", C_AMBER_BG, C_AMBER),
        ]
        for i, (t, desc, bg, col) in enumerate(steps):
            sy = 166 + i * 104
            draw_rrect(d, (66, sy, 594, sy + 88), r=12, fill=bg, outline=col)
            d.text((86, sy + 14), t, font=F_BODY_B, fill=C_TEXT)
            d.text((86, sy + 46), desc, font=F_SMALL, fill=C_MUTED)

        draw_rrect(d, (650, 92, 1240, 626), r=18, fill=C_CARD, outline=C_GREEN, width=3)
        d.text((676, 114), "賣家錢包即時撥款入帳通知", font=F_H2, fill=C_TEXT)
        if p > 0.35:
            draw_rrect(d, (676, 166, 1212, 290), r=14, fill=C_GREEN, width=0)
            d.text((700, 184), "通知：綠燈特權生效，貨款已極速入帳！", font=F_H2, fill=(255, 255, 255))
            d.text((700, 224), "訂單 ORD-920144 已滿送達 24 小時，立即撥付 80%（NT$ 19,920）", font=F_SMALL, fill=C_GREEN_BG)
            d.text((700, 250), "剩餘 20% 圈存準備金（NT$ 4,980）將於 T+15 結算入帳", font=F_SMALL, fill=(255, 255, 255))
        draw_rrect(d, (676, 316, 1212, 590), r=14, fill=(248, 250, 252), outline=C_BORDER)
        d.text((700, 336), "各筆訂單撥款試算表", font=F_BODY_B, fill=C_TEXT)
        rows = [
            ("ORD-920144（[綠燈] 綠燈 80%）", f"已撥 NT$ {int(e * 19920):,}", "圈存 NT$ 4,980"),
            ("ORD-920188（[金盾] 金盾 90%）", f"已撥 NT$ {int(e * 22410):,}", "圈存 NT$ 2,490"),
            ("ORD-920205（超過日 3 倍上限）", "已撥 NT$ 0", "全額轉 T+15"),
        ]
        for i, (oid, paid, held) in enumerate(rows):
            ry = 382 + i * 64
            draw_rrect(d, (696, ry, 1192, ry + 52), r=10, fill=C_CARD, outline=C_BORDER)
            d.text((712, ry + 14), oid, font=F_SMALL_B, fill=C_TEXT)
            d.text((970, ry + 14), paid, font=F_SMALL_B, fill=C_GREEN)
            d.text((1095, ry + 14), held, font=F_SMALL, fill=C_AMBER)
        draw_cursor(d, 760 + e * 220, 230, clicking=(0.35 < p < 0.45))

    else:
        # Phase 3/4 Unboxing freeze alert + 72h Yellow Appeal Form
        draw_rrect(d, (40, 92, 1240, 210), r=16, fill=C_ROSE_BG, outline=C_ROSE, width=3)
        d.text((70, 112), "[!] 開箱防偽比對異常即時警示：訂單 ORD-884120 款項已自動凍結圈存！", font=F_H2, fill=C_ROSE)
        d.text((70, 152), "買家開箱掃描僅 41 分（低於第 2 階段基準防偽檔），系統已暫停撥款並自動開啟退貨爭議溝通室。", font=F_BODY, fill=C_TEXT)

        draw_rrect(d, (40, 234, 1240, 626), r=18, fill=C_CARD, outline=C_AMBER, width=2)
        d.text((70, 256), "[黃燈] 黃燈 72 小時申訴倒數與基準舉證提交", font=F_H2, fill=C_AMBER)
        draw_pill(d, 980, 254, f"倒數 71 小時 {59 - int(e*15)} 分", C_AMBER_BG, C_AMBER)
        d.text((70, 306), "1. 出貨基準佐證說明：", font=F_BODY_B, fill=C_TEXT)
        draw_rrect(d, (70, 338, 1210, 412), r=10, fill=(255, 251, 235), outline=C_AMBER)
        d.text((90, 356), "已附上出貨前完整封箱 6 面錄影與 TX_RESIDENT_YELLOW_14P 加密雜湊檔，請求與買家開箱片比對裁決。", font=F_BODY, fill=C_TEXT)
        draw_rrect(d, (70, 434, 610, 520), r=12, fill=C_GREEN_BG, outline=C_GREEN)
        d.text((90, 454), "[OK] 已附出貨封箱基準影片：seal_pack_884120.mp4", font=F_BODY_B, fill=C_GREEN)
        d.text((90, 484), "[OK] 自動調出第 2 階段 HMAC-SHA256 加密基準防偽檔", font=F_SMALL, fill=C_MUTED)
        draw_rrect(d, (640, 434, 1210, 520), r=12, fill=C_SKY_BG, outline=C_SKY)
        d.text((660, 454), "⚖️ 送出後狀態：⏳ 等待基準比對裁決（裁決前維持黃燈警示）", font=F_BODY_B, fill=C_SKY)
        d.text((660, 484), "通過 → 解除黃燈更新基準 ｜ 失敗 → 扣 8 分並撤銷極速撥款特權", font=F_SMALL, fill=C_MUTED)
        draw_rrect(d, (870, 544, 1210, 598), r=12, fill=C_AMBER, width=0)
        d.text((915, 558), "送出 72 小時舉證申訴", font=F_BODY_B, fill=(255, 255, 255))
        draw_cursor(d, 920 + e * 120, 570, clicking=(0.7 < p < 0.85))

    draw_subtitle(d, subs[s_idx][1], subs[s_idx][0])
    return img


# ---------------------------------------------------------------------------
# BUYER WALKTHROUGH SCENES (6 scenes)
# ---------------------------------------------------------------------------
def render_buyer_scene(s_idx: int, p: float) -> Image.Image:
    img = Image.new('RGB', (W, H), C_BG)
    d = ImageDraw.Draw(img)
    e = ease_out(p)

    stages = [
        "買家商城首頁：五燈獎透明辨識 ＋ 紅燈自動隱藏商品",
        "三段式輿情報告：文字雲 ＋ 圓餅圖 ＋ LLM/NER ＋ 原文快照",
        "安全收銀台：白話文消保條款 ＋ 買家退貨率 ＋ 綠界簽章",
        "第三階段反詐欺實測：裝置指紋圖論攔截洗單與 Ghostban",
        "第三階段開箱驗貨：Product Face ID 6 面比對 ＋ 必傳佐證退貨",
        "買家評論實測：高信用＋實拍置頂 與 [警示] 5星負評語意優先",
    ]
    subs = [
        ("買家・挑品", "商城前台清晰標示金/綠/藍/黃燈，藍燈主動標示無條件退貨保障；紅燈高風險賣家自動隱藏"),
        ("買家・查評", "同時查看商品與賣家評論，支援文字雲、NER 品牌聲量及一鍵檢視「原文快照」不遇 404"),
        ("買家・結帳", "結帳自動將賣家條款轉為白話文標籤，顯示買家近 30 天退貨率並支援綠界 SHA-256 測試刷卡"),
        ("第三階段・防刷", "當圖論演算法偵測到同裝置多帳號共謀集團，立即將洗評設為 Ghostban 並於結帳直接攔截"),
        ("第三階段・驗貨", "取貨後可開啟 Product Face ID 開箱比對基準檔；爭議退貨強制上傳開箱片或未拆封照"),
        ("買家・留評", "「高信用＋附實拍」評論自動置頂；就算給 5 顆星寫寄錯或瑕疵，系統依語意轉為負評"),
    ]

    draw_chrome(d, "買家視角模擬", C_SKY, stages[s_idx], s_idx, 6)

    if s_idx == 0:
        cards = [
            ("[金盾] 金盾 VIP 98 分", "iPhone 15 128G 公司貨", "NT$ 24,900", "掃描 89 分｜賣家評論 10", C_AMBER_BG, C_AMBER),
            ("[綠燈] 綠燈標準 82 分", "AeroShield 防風防水外套", "NT$ 2,680", "掃描 86 分｜免費換尺碼", C_GREEN_BG, C_GREEN),
            ("[藍燈] 藍燈沙盒 80 分", "山霧手拉坯雙層馬克杯", "NT$ 790", "藍燈享有平台無條件退貨保障", C_SKY_BG, C_SKY),
            ("[黃燈] 黃燈警告 56 分", "iPhone 14 Pro 福利機", "NT$ 17,500", "[警示] 退貨率偏高・申訴期", C_AMBER_BG, C_ROSE),
        ]
        for i, (light, title, price, meta, bg, col) in enumerate(cards):
            cx = 40 + i * 305
            draw_rrect(d, (cx, 96, cx + 286, 460), r=16, fill=C_CARD, outline=C_SKY if (i == 0 and p > 0.5) else C_BORDER, width=3 if (i == 0 and p > 0.5) else 2)
            draw_rrect(d, (cx + 14, 110, cx + 272, 260), r=12, fill=(241, 245, 249), outline=C_BORDER)
            draw_pill(d, cx + 22, 120, light, bg, col)
            d.text((cx + 20, 276), title, font=F_BODY_B, fill=C_TEXT)
            d.text((cx + 20, 312), meta, font=F_SMALL, fill=C_MUTED)
            d.text((cx + 20, 352), price, font=F_H2, fill=C_SKY)
            draw_rrect(d, (cx + 20, 396, cx + 266, 440), r=10, fill=C_SKY, width=0)
            d.text((cx + 88, 406), "查看與購買", font=F_BODY_B, fill=(255, 255, 255))

        draw_rrect(d, (40, 486, 1240, 622), r=16, fill=C_ROSE_BG, outline=C_ROSE)
        d.text((70, 506), "[紅燈] 紅燈高風險賣家已自動從前台隱形下架（黑心低價清倉館 30 分）", font=F_H2, fill=C_ROSE)
        d.text((70, 548), "系統自動隱藏含空包彈／嚴重仿冒裁決記錄之賣場商品，買家於賣場列表完全搜尋不到。", font=F_BODY, fill=C_TEXT)
        draw_cursor(d, 480 - e * 300, 360 + e * 60, clicking=(0.6 < p < 0.7))

    elif s_idx == 1:
        draw_rrect(d, (40, 92, 620, 370), r=16, fill=C_CARD, outline=C_BORDER)
        d.text((64, 112), "(1) 重點文字雲 ＋ (2) 好壞評圓餅圖", font=F_H2, fill=C_TEXT)
        words = [("出貨快", 26, C_GREEN, 90, 175), ("品質優質", 24, C_SKY, 240, 195), ("包裝完整", 22, C_GREEN, 120, 245), ("正品公司貨", 20, C_INDIGO, 260, 260), ("與圖相符", 19, C_SKY, 100, 305)]
        for wt, sz, wc, wx, wy in words:
            d.text((wx, wy), wt, font=load_font(sz, True), fill=wc)
        d.pieslice((430, 170, 580, 320), 0, 310, fill=C_GREEN)
        d.pieslice((430, 170, 580, 320), 310, 360, fill=C_SKY)

        draw_rrect(d, (650, 92, 1240, 370), r=16, fill=C_INDIGO_BG, outline=C_INDIGO)
        d.text((674, 112), "LLM ＋ 命名實體辨識（NER）品牌聲量報告", font=F_H2, fill=C_INDIGO)
        d.text((674, 152), "A 級・品牌聲譽優良（正向 100% / 負向 0%）", font=F_BODY_B, fill=C_GREEN)
        ents = [("[BRAND] Apple/iPhone ×6", 674, 196), ("[SERVICE] 出貨/包裝 ×5", 940, 196), ("[BRAND] SGS/BSMI ×3", 674, 246), ("[SERVICE] 退貨/保固 ×4", 940, 246)]
        for et, ex, ey in ents:
            draw_pill(d, ex, ey, et, C_CARD, C_TEXT, F_SMALL_B)
        d.text((674, 308), "已自動隔離 PTT 髒話 / Threads 水軍模板 / 物流責任誤扣", font=F_SMALL_B, fill=C_INDIGO)

        draw_rrect(d, (40, 392, 1240, 626), r=16, fill=C_CARD, outline=C_BORDER)
        d.text((64, 412), "(3) 全量輿論明細表 ＋ 「原文快照」彈窗實測", font=F_H2, fill=C_TEXT)
        draw_rrect(d, (64, 456, 1212, 520), r=10, fill=(248, 250, 252), outline=C_BORDER)
        d.text((82, 474), "PTT ・ ptt_applefan ｜ 這間盾信嚴選旗艦館的 iPhone 15 價格透明而且鏡頭模組實拍很清楚", font=F_BODY, fill=C_TEXT)
        draw_pill(d, 980, 470, "原文快照", C_INDIGO, (255, 255, 255))
        draw_pill(d, 1100, 470, "搜尋 PTT (開啟)", C_SKY, (255, 255, 255))
        if p > 0.45:
            draw_rrect(d, (320, 440, 1190, 608), r=14, fill=C_CARD, outline=C_INDIGO, width=3)
            d.text((346, 458), "示範輿情存檔快照（站內直接完整檢視・外部連結指向 PTT 真實搜尋）", font=F_BODY_B, fill=C_INDIGO)
            d.text((346, 496), "作者：ptt_applefan ｜ 語意分數：+0.88 ｜ 採納狀態：已採納計分", font=F_SMALL, fill=C_GREEN)
            d.text((346, 526), "原文：這間盾信嚴選旗艦館的 iPhone 15 價格透明而且鏡頭模組實拍很清楚，售後回應快", font=F_BODY, fill=C_TEXT)
            d.text((346, 562), "關鍵字：[價格透明] [回應快] [實拍清楚]", font=F_SMALL_B, fill=C_SKY)
        draw_cursor(d, 1020, 485, clicking=(0.4 < p < 0.5))

    elif s_idx == 2:
        draw_rrect(d, (40, 92, 620, 626), r=18, fill=C_CARD, outline=C_BORDER)
        d.text((66, 114), "結帳白話文消保條款自動轉譯", font=F_H2, fill=C_TEXT)
        tags = ["[OK] 15 天鑑賞期（高於法定 7 天）", "[OK] 免費到府收件退貨", "[OK] 3 天內完成退款", "[OK] 拆封合理檢視免整新費", "[說明] 已揭露 7 大合理例外情事"]
        for i, tg in enumerate(tags):
            ty = 166 + i * 56
            draw_rrect(d, (66, ty, 594, ty + 46), r=10, fill=C_SKY_BG, outline=C_SKY)
            d.text((86, ty + 11), tg, font=F_BODY_B, fill=C_TEXT)
        draw_rrect(d, (66, 470, 594, 590), r=12, fill=C_GREEN_BG, outline=C_GREEN)
        d.text((86, 490), "買家信用檢核（近 30 天歸責買方退貨率）", font=F_BODY_B, fill=C_GREEN)
        d.text((86, 524), "目前退貨率：0%（<= 60% 門檻）→ 完整享有免運退貨保障！", font=F_BODY, fill=C_TEXT)

        draw_rrect(d, (650, 92, 1240, 626), r=18, fill=C_CARD, outline=C_BORDER)
        d.text((676, 114), "綠界 ECPay 沙盒刷卡 & CheckMacValue", font=F_H2, fill=C_TEXT)
        draw_rrect(d, (676, 166, 1212, 340), r=14, fill=(248, 250, 252), outline=C_SKY)
        d.text((696, 186), "應付總金額：NT$ 24,900（貨到付款 / 銀行轉帳 / 綠界測試）", font=F_BODY_B, fill=C_TEXT)
        d.text((696, 224), "SHA-256 CheckMacValue：", font=F_SMALL_B, fill=C_MUTED)
        d.text((696, 252), "A9F3C81E772B4D10...68F1E249D03B2C11", font=F_SMALL_B, fill=C_SKY)
        d.text((696, 290), "[OK] 沙盒簽章驗證通過（1|OK 回調檢核成功）", font=F_BODY_B, fill=C_GREEN)
        draw_rrect(d, (880, 520, 1212, 586), r=12, fill=C_SKY, width=0)
        d.text((970, 540), "確認送出訂單", font=F_H2, fill=(255, 255, 255))
        draw_cursor(d, 800 + e * 210, 400 + e * 150, clicking=(0.75 < p < 0.85))

    elif s_idx == 3:
        draw_rrect(d, (40, 92, 620, 626), r=18, fill=C_CARD, outline=C_ROSE, width=3)
        d.text((66, 114), "[!] 結帳遭遇圖論裝置指紋集團攔截", font=F_H2, fill=C_ROSE)
        d.text((66, 152), "偵測裝置 DFP-A491C2B0 與 4 個帳號共用同裝置！", font=F_BODY_B, fill=C_TEXT)
        draw_rrect(d, (66, 196, 594, 410), r=14, fill=C_DARK, outline=C_ROSE)
        d.text((90, 214), "BFS 連通分量圖譜（風險分數：100/100）", font=F_SMALL_B, fill=(253, 164, 175))
        for i, acc in enumerate(["陳小買", "可疑小號 A", "可疑小號 B"]):
            ay = 252 + i * 48
            d.line((250, ay + 16, 400, 316), fill=(244, 63, 94), width=3)
            draw_rrect(d, (90, ay, 250, ay + 34), r=8, fill=(76, 5, 25), outline=C_ROSE)
            d.text((104, ay + 6), acc, font=F_SMALL_B, fill=(255, 255, 255))
        draw_rrect(d, (400, 296, 574, 336), r=8, fill=(76, 5, 25), outline=C_ROSE)
        d.text((414, 306), "DFP-A491C2B0", font=F_SMALL_B, fill=(253, 164, 175))
        draw_rrect(d, (66, 440, 594, 514), r=12, fill=C_ROSE_BG, outline=C_ROSE)
        d.text((86, 456), "系統已於結帳付款環節直接攔截交易，防止刷單！", font=F_BODY_B, fill=C_ROSE)
        draw_rrect(d, (66, 536, 594, 596), r=12, fill=(148, 163, 184), width=0)
        d.text((185, 554), "[封鎖] 偵測風險裝置已攔截結帳", font=F_BODY_B, fill=(255, 255, 255))

        draw_rrect(d, (650, 92, 1240, 626), r=18, fill=C_CARD, outline=C_INDIGO, width=2)
        d.text((676, 114), "[隱形] Ghostban 洗評隱形隔離機制", font=F_H2, fill=C_INDIGO)
        draw_rrect(d, (676, 166, 1212, 360), r=12, fill=(248, 250, 252), outline=C_BORDER)
        d.text((696, 184), "【洗評帳號自己看到的畫面】", font=F_BODY_B, fill=C_TEXT)
        draw_rrect(d, (696, 222, 1192, 340), r=10, fill=C_CARD, outline=C_ROSE)
        d.text((714, 240), "★5 我買十支全部超讚快買", font=F_BODY, fill=C_TEXT)
        draw_pill(d, 714, 286, "[隱形] Ghostban（僅自己可見・評分權重 0）", C_ROSE_BG, C_ROSE)

        draw_rrect(d, (676, 390, 1212, 590), r=12, fill=C_GREEN_BG, outline=C_GREEN)
        d.text((696, 410), "【其他所有正常買家＆輿情計算引擎看到的畫面】", font=F_BODY_B, fill=C_GREEN)
        d.text((696, 454), "• 該則洗評已徹底隱藏，不影響其他買家購物決策", font=F_BODY, fill=C_TEXT)
        d.text((696, 490), "• 賣家評分與輿情報告完全不計入此留言（權重為 0）", font=F_BODY, fill=C_TEXT)
        d.text((696, 526), "• 僅發評本人與平台管理員後台可稽核紀錄", font=F_BODY, fill=C_TEXT)
        draw_cursor(d, 360, 560, clicking=(0.5 < p < 0.6))

    elif s_idx == 4:
        draw_rrect(d, (40, 92, 620, 626), r=18, fill=C_DARK, outline=(56, 189, 248))
        d.text((66, 114), "買家開箱 Product Face ID 6 面比對", font=F_H2, fill=(125, 211, 252))
        draw_rrect(d, (66, 166, 594, 370), r=12, fill=C_DARK2, outline=(52, 211, 153))
        d.text((90, 186), "案例 A：開箱比對賣家基準防偽檔（iPhone 15）", font=F_BODY_B, fill=(255, 255, 255))
        d.text((90, 224), "比對分數：89 分 >= 60 分｜同一實物驗證 PASS", font=F_H2, fill=(52, 211, 153))
        d.text((90, 274), "[OK] 無掉包異常，可安心按「確認收貨」結案！", font=F_BODY, fill=(203, 213, 225))
        draw_rrect(d, (66, 396, 594, 596), r=12, fill=(76, 5, 25), outline=C_ROSE)
        d.text((90, 416), "案例 B：收到被調包商品（開箱比對僅 38 分）", font=F_BODY_B, fill=(253, 164, 175))
        d.text((90, 456), "[!] 系統自動凍結訂單撥款 ＋ 通知賣家後台亮警示", font=F_BODY_B, fill=(255, 255, 255))
        d.text((90, 496), "自動開啟「雙軌退貨溝通室」保留雙方開箱佐證", font=F_BODY, fill=(254, 205, 211))

        draw_rrect(d, (650, 92, 1240, 626), r=18, fill=C_CARD, outline=C_BORDER)
        d.text((676, 114), "買家爭議退貨強制必傳佐證 ＋ 雙軌溝通室", font=F_H2, fill=C_TEXT)
        draw_rrect(d, (676, 166, 1212, 340), r=12, fill=C_ROSE_BG, outline=C_ROSE)
        d.text((696, 184), "申請歸責賣家退貨（瑕疵 / 貨不對板）", font=F_BODY_B, fill=C_TEXT)
        d.text((696, 222), "* 必傳佐證：未拆封照片或完整開箱影片", font=F_BODY_B, fill=C_ROSE)
        d.text((696, 260), "[OK] 已上傳：buyer_unbox_proof.mp4（準備調閱基準檔比對）", font=F_BODY, fill=C_GREEN)
        draw_rrect(d, (676, 366, 1212, 596), r=12, fill=(248, 250, 252), outline=C_BORDER)
        d.text((696, 386), "雙方退貨溝通頻道（賣家另可私下向平台提封箱影片仲裁）", font=F_BODY_B, fill=C_TEXT)
        d.text((696, 430), "買家：剛開箱發現機身與基準圖不符，已附上開箱影片。", font=F_BODY, fill=C_SKY)
        d.text((696, 470), "平台風控：已同步凍結款項並調閱賣家封箱防偽檔進行仲裁。", font=F_BODY, fill=C_AMBER)
        draw_cursor(d, 900, 310, clicking=(0.55 < p < 0.65))

    else:
        draw_rrect(d, (40, 92, 1240, 626), r=18, fill=C_CARD, outline=C_BORDER)
        d.text((66, 114), "買家留評動態排序（置頂權重）＆ 語意優先星文不符攔截", font=F_H2, fill=C_TEXT)
        reviews = [
            ("陳小買 [高信用]高信用買家 📷附實拍圖置頂", "★5", "商品品質優質且與圖片相符", "+0.9 [OK] 已採納（置頂）", C_GREEN_BG, C_GREEN),
            ("陳小買（故意給 5 星但寫寄錯商品）", "★5", "送來的商品與實際不一樣我要的是iphone他給我oppo", "-0.9 [警示] 星文不符・依文字轉重度負評", C_AMBER_BG, C_ROSE),
            ("路人帳號（灌水/亂碼自動隱藏）", "★5", "asdfgh111111", "0 [拒絕] 買家前台自動隱藏不計分", (241, 245, 249), C_MUTED),
        ]
        for i, (author, star, txt, verdict, bg, col) in enumerate(reviews):
            ry = 172 + i * 145
            draw_rrect(d, (66, ry, 1210, ry + 124), r=14, fill=bg, outline=col, width=2)
            d.text((88, ry + 14), f"{author}    {star}", font=F_BODY_B, fill=C_TEXT)
            draw_pill(d, 850, ry + 12, verdict, C_CARD, col)
            d.text((88, ry + 58), f"留言內容：「{txt}」", font=F_H2, fill=C_TEXT)
        draw_cursor(d, 980, 340, clicking=(0.6 < p < 0.7))

    draw_subtitle(d, subs[s_idx][1], subs[s_idx][0])
    return img


# ---------------------------------------------------------------------------
# ADMIN & BACKEND SHOWCASE SCENES (6 scenes)
# ---------------------------------------------------------------------------
def render_admin_scene(s_idx: int, p: float) -> Image.Image:
    img = Image.new('RGB', (W, H), C_BG)
    d = ImageDraw.Draw(img)
    e = ease_out(p)

    stages = [
        "管理員風控中台：6 大功能模組與全站賣家五燈即時監控",
        "黃燈 72 小時申訴：調出第 2 階段基準防偽檔自動比對與裁決",
        "全網多來源輿情爬蟲中心：PTT 推文 / Dcard / Threads / Mobile01 / 新聞",
        "裝置指紋與圖論防刷中心：BFS 連通圖偵測與 Ghostban 稽核",
        "雲端 6 大法定標準庫同步 ＋ 全站內部 NLP 條款圖文客服抓漏",
        "FastAPI 統一後端架構 ＋ HMAC-SHA256 防偽金庫與自動結算排程",
    ]
    subs = [
        ("管理後台・總覽", "管理員專屬風控中台涵蓋仲裁、憑證覆核、對帳、法規 NLP、網路爬蟲與圖論反詐欺"),
        ("管理後台・裁決", "接收買賣雙方證據後自動調出第 2 階段基準檔比對：通過解除黃燈；失敗扣 8 分撤銷極速撥款"),
        ("後端爬蟲・即時", "後端對 PTT、Dcard、Threads、Mobile01、台灣新聞即時爬蟲並寫入 GET /api/crawl-logs"),
        ("後端防刷・圖論", "透過 BFS 搜尋共用裝置指紋集群，紅線標示共謀帳號，連動前台 Ghostban 與結帳攔截"),
        ("管理後台・NLP", "更新雲端法定標準立即重算全站賣家條款分，並批次掃描所有賣場描述與退貨客服對話"),
        ("統一後端・API", "FastAPI 整合 OpenCV 6 面掃描、forensic_vault 加密封存、綠界簽章與滾動圈存結算"),
    ]

    draw_chrome(d, "管理員＆後端展示", C_DARK2, stages[s_idx], s_idx, 6)

    if s_idx == 0:
        sellers = [
            ("[金盾] 金盾 VIP (98分)", "盾信嚴選旗艦館", "90% 極速撥款・無爭議 162 筆", C_AMBER_BG, C_AMBER),
            ("[綠燈] 綠燈標準 (82分)", "AeroShield 戶外機能選物", "80% 極速撥款・SGS 認證", C_GREEN_BG, C_GREEN),
            ("[藍燈] 藍燈沙盒 (80分)", "山霧職人手沖器皿", "T+15 託管・沙盒期 16/50 筆", C_SKY_BG, C_SKY),
            ("[藍燈] 測試新進 (60分)", "測試新進賣家（待掃描）", "0 商品・待 eKYC 與掃描建檔", C_SKY_BG, C_MUTED),
            ("[黃燈] 黃燈警告 (56分)", "極光通訊福利機專賣", "72h 申訴倒數・暫停極速撥款", C_AMBER_BG, C_ROSE),
            ("[紅燈] 紅燈封鎖 (30分)", "黑心低價清倉館（已隱藏）", "假貨/空包彈封鎖・凍結全部貨款", C_ROSE_BG, C_ROSE),
        ]
        for i, (badge, name, desc, bg, col) in enumerate(sellers):
            col_i, row_i = i % 2, i // 2
            sx, sy = 40 + col_i * 610, 96 + row_i * 176
            draw_rrect(d, (sx, sy, sx + 590, sy + 156), r=16, fill=C_CARD, outline=col, width=2)
            draw_pill(d, sx + 22, sy + 20, badge, bg, col)
            d.text((sx + 22, sy + 64), name, font=F_H2, fill=C_TEXT)
            d.text((sx + 22, sy + 104), desc, font=F_BODY, fill=C_MUTED)
        draw_cursor(d, 300 + e * 620, 260 + e * 180, clicking=(0.5 < p < 0.6))

    elif s_idx == 1:
        draw_rrect(d, (40, 96, 1240, 624), r=18, fill=C_CARD, outline=C_AMBER, width=2)
        d.text((70, 118), "[黃燈] 黃燈 72 小時申訴・第 2 階段基準防偽檔自動比對裁決台", font=F_H2, fill=C_TEXT)
        cols = [
            ("第 2 階段基準防偽檔", "iPhone 14 Pro 256G 福利機\n基準掃描：76 分\nTX_RESIDENT_YELLOW_14P\nHMAC-SHA256 驗簽通過", C_SKY_BG, C_SKY),
            ("買家必傳退貨佐證", "已上傳開箱影片：\nbuyer_unbox_14p.mp4\n比對基準僅 42 分（外觀斷電異常）\n強制凍結款項待裁決", C_ROSE_BG, C_ROSE),
            ("賣家申訴與封箱佐證", "已提交說明 + 封箱照\n系統比對建議：\n偵測買家開箱異常 -> 建議駁回\n管理員執行一鍵終局裁決", C_AMBER_BG, C_AMBER),
        ]
        for i, (t, body, bg, col) in enumerate(cols):
            cx = 70 + i * 388
            draw_rrect(d, (cx, 174, cx + 366, 444), r=14, fill=bg, outline=col)
            d.text((cx + 20, 194), t, font=F_H2, fill=col)
            for li, line in enumerate(body.split('\n')):
                d.text((cx + 20, 244 + li * 40), line, font=F_BODY, fill=C_TEXT)

        draw_rrect(d, (70, 474, 620, 578), r=14, fill=C_GREEN, width=0)
        d.text((130, 508), "[OK] 裁決申訴通過（解除黃燈並更新基準）", font=F_BODY_B, fill=(255, 255, 255))
        draw_rrect(d, (660, 474, 1210, 578), r=14, fill=C_ROSE, width=0)
        d.text((725, 508), "[拒絕] 裁決申訴失敗（扣 8 分＋撤銷極速撥款）", font=F_BODY_B, fill=(255, 255, 255))
        draw_cursor(d, 740 + e * 180, 520, clicking=(0.7 < p < 0.85))

    elif s_idx == 2:
        draw_rrect(d, (40, 96, 1240, 624), r=18, fill=C_CARD, outline=C_BORDER)
        d.text((70, 118), "全網多來源輿情爬蟲控制台（POST /api/crawl-opinion & GET /api/crawl-logs）", font=F_H2, fill=C_TEXT)
        srcs = [("PTT (含 div.push 推文)", "抓回 6 筆", C_SKY), ("Dcard API/RSS", "抓回 5 筆", C_INDIGO), ("Threads Meta/RSS", "抓回 4 筆", C_DARK2), ("Mobile01 論壇", "抓回 4 筆", C_GREEN), ("台灣 Google 新聞", "抓回 5 筆", C_AMBER)]
        for i, (sn, cnt, sc) in enumerate(srcs):
            sx = 70 + i * 228
            ok = p > i * 0.14
            draw_rrect(d, (sx, 174, sx + 214, 290), r=12, fill=C_CARD, outline=sc, width=2)
            d.text((sx + 14, 192), sn, font=F_SMALL_B, fill=C_TEXT)
            d.text((sx + 14, 238), cnt if ok else "爬取中...", font=F_H2, fill=sc)

        draw_rrect(d, (70, 318, 1210, 594), r=14, fill=(248, 250, 252), outline=C_BORDER)
        d.text((90, 336), "後端爬蟲歷史紀錄（backend/crawl_history.json）", font=F_BODY_B, fill=C_TEXT)
        logs = [
            ("[賣家] 盾信嚴選旗艦館", "PTT 5 ・ Dcard 4 ・ Threads 3 ・ Mobile01 3 ・ 台灣新聞 4", "採納 17 / 過濾 2 ・ 扣分 -0"),
            ("[商品] iPhone 15 128G", "PTT 6 ・ Dcard 5 ・ Threads 4 ・ Mobile01 4 ・ 台灣新聞 5", "採納 21 / 過濾 3 ・ 扣分 -0"),
            ("[商品] iPhone 14 Pro 福利機", "PTT 5 ・ Dcard 4 ・ Threads 3 ・ Mobile01 2 ・ 台灣新聞 3", "採納 14 / 過濾 3 ・ 扣分 -10"),
        ]
        for i, (t, st, res) in enumerate(logs):
            ly = 382 + i * 66
            draw_rrect(d, (90, ly, 1190, ly + 54), r=10, fill=C_CARD, outline=C_BORDER)
            d.text((108, ly + 15), t, font=F_SMALL_B, fill=C_TEXT)
            d.text((380, ly + 15), st, font=F_SMALL, fill=C_MUTED)
            d.text((930, ly + 15), res, font=F_SMALL_B, fill=C_GREEN if '-0' in res else C_ROSE)
        draw_cursor(d, 400 + e * 400, 240, clicking=(0.65 < p < 0.75))

    elif s_idx == 3:
        draw_rrect(d, (40, 96, 1240, 624), r=18, fill=C_DARK, outline=C_ROSE, width=2)
        d.text((70, 118), "裝置指紋與圖論（BFS 連通分量）防刷監控後台", font=F_H2, fill=(253, 164, 175))
        draw_pill(d, 930, 118, "[!] 發現 1 組 4 帳號共用裝置集團", C_ROSE, (255, 255, 255))
        accs = [("陳小買 (高信用買家)", 190, True), ("可疑免洗小號 A", 290, True), ("可疑免洗小號 B", 390, True), ("山霧職人（正常）", 510, False)]
        devs = [("DFP-A491C2B0 (3 帳號共用)", 290, True), ("DFP-98F011C4 (獨立)", 510, False)]
        for name, ay, fl in accs:
            target_y = 310 if fl else 530
            d.line((340, ay + 20, 760, target_y), fill=(244, 63, 94) if fl else (56, 189, 248), width=3 if fl else 2)
            draw_rrect(d, (90, ay, 340, ay + 42), r=10, fill=(76, 5, 25) if fl else C_DARK2, outline=C_ROSE if fl else C_SKY)
            d.text((106, ay + 10), name, font=F_BODY_B, fill=(255, 255, 255))
        for dname, dy, fl in devs:
            draw_rrect(d, (760, dy, 1180, dy + 46), r=10, fill=(76, 5, 25) if fl else C_DARK2, outline=C_ROSE if fl else C_SKY)
            d.text((776, dy + 12), dname, font=F_BODY_B, fill=(253, 164, 175) if fl else (125, 211, 252))
        draw_cursor(d, 550, 310, clicking=(0.5 < p < 0.6))

    elif s_idx == 4:
        draw_rrect(d, (40, 96, 620, 624), r=18, fill=C_CARD, outline=C_BORDER)
        d.text((66, 116), "雲端 6 大法定標準庫（批次重算）", font=F_H2, fill=C_TEXT)
        rules = ["1. 法定最低鑑賞期：7 天（同步中）", "2. 法定退貨運費：賣家全額負擔", "3. 最晚退款期限：15 天內", "4. 允許合理拆封檢視權", "5. 事前揭露 7 大合理例外情事", "6. 禁止霸王條款（90 天首犯豁免機制）"]
        for i, rl in enumerate(rules):
            ry = 172 + i * 68
            draw_rrect(d, (66, ry, 594, ry + 54), r=10, fill=C_SKY_BG, outline=C_SKY)
            d.text((86, ry + 15), rl, font=F_BODY_B, fill=C_TEXT)

        draw_rrect(d, (650, 96, 1240, 624), r=18, fill=C_CARD, outline=C_INDIGO)
        d.text((676, 116), "全站賣場內部 NLP 違規條款稽核", font=F_H2, fill=C_INDIGO)
        audits = [
            ("盾信嚴選旗艦館", "掃描 4 處：0 違規", True),
            ("AeroShield 戶外選物", "掃描 4 處：0 違規", True),
            ("山霧職人手沖器皿", "掃描 2 處：0 違規", True),
            ("極光通訊福利機專賣", "[!] 檢出 1 項違規：特價品不退", False),
        ]
        for i, (sn, st, ok) in enumerate(audits):
            ay = 176 + i * 102
            draw_rrect(d, (676, ay, 1212, ay + 84), r=12, fill=C_GREEN_BG if ok else C_ROSE_BG, outline=C_GREEN if ok else C_ROSE)
            d.text((696, ay + 14), sn, font=F_BODY_B, fill=C_TEXT)
            d.text((696, ay + 46), st, font=F_BODY, fill=C_GREEN if ok else C_ROSE)
        draw_cursor(d, 950, 500, clicking=(0.6 < p < 0.7))

    else:
        draw_rrect(d, (40, 96, 1240, 624), r=18, fill=C_DARK, outline=(56, 189, 248), width=2)
        d.text((70, 118), "FastAPI 後端統一服務引擎與安全結算排程（Port 8000）", font=F_H2, fill=(125, 211, 252))
        eps = [
            ("POST /api/verify-cert", "BSMI / SGS Vision OCR / Google Maps 憑證"),
            ("POST /api/forensic/seal-baseline", "HMAC-SHA256 鎖定摩爾紋/陀螺儀/GPS 基準檔"),
            ("POST /api/analyze_six_face_match", "OpenCV 6 面結構＆質感防偽評分（>=60）"),
            ("POST /api/crawl-opinion", "PTT/Dcard/Threads/Mobile01/新聞爬蟲＋過濾"),
            ("POST /api/ecpay/create-order", "綠界 ECPay SHA-256 CheckMacValue 簽章"),
            ("POST /api/settlement/run", "24h 80~90% 極速撥款＋3倍上限＋T+15 結算"),
        ]
        for i, (ep, desc) in enumerate(eps):
            col_i, row_i = i % 2, i // 2
            ex, ey = 70 + col_i * 580, 174 + row_i * 124
            draw_rrect(d, (ex, ey, ex + 560, ey + 104), r=12, fill=C_DARK2, outline=(52, 211, 153) if p > i * 0.1 else (71, 85, 105))
            d.text((ex + 18, ey + 18), ep, font=F_BODY_B, fill=(56, 189, 248))
            d.text((ex + 18, ey + 56), desc, font=F_BODY, fill=(226, 232, 240))
        draw_rrect(d, (70, 550, 1210, 602), r=10, fill=(20, 83, 45), outline=(52, 211, 153))
        d.text((92, 565), "[OK] 全部前後端自動化測試通過：ALL_BACKEND_TESTS_OK (Steps 1-9) ｜ ALL_SOP_ENGINES_OK ｜ vite build OK", font=F_BODY_B, fill=(187, 247, 208))

    draw_subtitle(d, subs[s_idx][1], subs[s_idx][0])
    return img


def build_video(filename: str, preview_name: str, renderer):
    out_webm = os.path.join(OUT_DIR, filename)
    fourcc = cv2.VideoWriter_fourcc(*'VP80')
    writer = cv2.VideoWriter(out_webm, cv2.CAP_FFMPEG, fourcc, FPS, (W, H))
    if not writer.isOpened():
        raise RuntimeError(f"Failed to open VideoWriter for {out_webm}")

    keyframes = []
    for s_idx in range(6):
        for f_idx in range(FRAMES_PER_SCENE):
            p = f_idx / max(1, FRAMES_PER_SCENE - 1)
            pil_img = renderer(s_idx, p)
            if f_idx == FRAMES_PER_SCENE // 2:
                keyframes.append(pil_img.copy())
            bgr = cv2.cvtColor(np.array(pil_img), cv2.COLOR_RGB2BGR)
            writer.write(bgr)
    writer.release()

    # Build 2x3 storyboard PNG collage (640x360 per tile -> 1920x720)
    tw, th = 640, 360
    board = Image.new('RGB', (tw * 3, th * 2), C_DARK)
    for idx, kf in enumerate(keyframes):
        col, row = idx % 3, idx // 3
        board.paste(kf.resize((tw, th), Image.Resampling.LANCZOS), (col * tw, row * th))
    preview_path = os.path.join(ARTIFACT_DIR, preview_name)
    board.save(preview_path)

    art_webm = os.path.join(ARTIFACT_DIR, filename)
    shutil.copy2(out_webm, art_webm)
    return out_webm, art_webm, preview_path


def main():
    # Remove old unplayable mp4v MP4 files if present
    for d in (OUT_DIR, ARTIFACT_DIR):
        for old_name in ('seller_walkthrough_demo.mp4', 'buyer_walkthrough_demo.mp4', 'admin_backend_showcase.mp4'):
            old_path = os.path.join(d, old_name)
            if os.path.exists(old_path):
                os.remove(old_path)

    specs = [
        ('seller_walkthrough_demo.webm', 'seller_preview.png', render_seller_scene),
        ('buyer_walkthrough_demo.webm', 'buyer_preview.png', render_buyer_scene),
        ('admin_backend_showcase.webm', 'admin_preview.png', render_admin_scene),
    ]
    for webm_name, prev_name, fn in specs:
        out_webm, art_webm, prev_path = build_video(webm_name, prev_name, fn)
        with open(out_webm, 'rb') as rf:
            head_bytes = rf.read(4096)
        magic = head_bytes[:4].hex()
        has_vp8 = b'V_VP8' in head_bytes

        cap = cv2.VideoCapture(out_webm)
        frame_count = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        ret0, _ = cap.read()
        cap.set(cv2.CAP_PROP_POS_FRAMES, frame_count // 2)
        ret_mid, _ = cap.read()
        cap.release()
        decoded_ok = bool(ret0 and ret_mid)
        size_kb = round(os.path.getsize(out_webm) / 1024, 1)
        print(
            f"GENERATED {webm_name}: magic={magic}, has_VP8={has_vp8}, frames={frame_count}, decoded_ok={decoded_ok}, size={size_kb}KB, preview={prev_path}",
            flush=True,
        )
        assert magic == '1a45dfa3' and has_vp8 and frame_count == FRAMES_PER_SCENE * 6 and decoded_ok


if __name__ == '__main__':
    main()
