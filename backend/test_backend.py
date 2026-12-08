"""
Timeout-protected backend integration test suite for TrustShield Mall.
Calls route handlers directly (avoiding Python 3.14 httpx/TestClient portal deadlock)
and enforces a hard 15-second daemon watchdog timer so it can never hang.
"""
import base64
import os
import pathlib
import sys
import threading

# Hard 15-second watchdog so this test script can never hang indefinitely
_watchdog = threading.Timer(15.0, lambda: os._exit(124))
_watchdog.daemon = True
_watchdog.start()

BACKEND_DIR = pathlib.Path(__file__).resolve().parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import cv2
import numpy as np

import ecpay_sandbox
import scanner_api


def _run_coro_sync(coro):
    """Execute a non-blocking coroutine directly without opening a Windows IOCP socketpair."""
    try:
        coro.send(None)
    except StopIteration as stop:
        return stop.value
    finally:
        coro.close()
    raise RuntimeError('Coroutine yielded unexpectedly')


class _MockRequest:
    """Minimal ASGI-like Request stub for testing async api_ecpay_callback."""

    def __init__(self, json_body: dict):
        self.headers = {'content-type': 'application/json'}
        self._body = json_body

    async def json(self):
        return self._body


def main():
    print('Step 1: health', flush=True)
    # 1. Health check
    h = scanner_api.health()
    assert h['status'] == 'ok' and h['opencv'] is True and h['ecpay_stage_ready'] is True, h

    print('Step 2: serve_scanner_ui', flush=True)
    # 2. Scanner UI HTML served with parent postMessage hook
    ui_resp = scanner_api.serve_scanner_ui()
    assert ui_resp.status_code == 200
    assert b'TRUSTSHIELD_SCAN_COMPLETE' in ui_resp.body

    print('Step 3: scan-product no scan', flush=True)
    # 3. /api/scan-product without real scan NEVER fabricates scores
    no_scan = scanner_api.api_scan_product(
        scanner_api.ProductScanGateRequest(product_name='iPhone 15')
    )
    assert no_scan['status'] == 'scan_required'
    assert no_scan['scan_score'] is None and no_scan['passed'] is False, no_scan

    print('Step 4: analyze_six_face_match', flush=True)
    # 4. Real OpenCV 6-face forensic analysis with synthetic product image
    img = np.full((320, 200, 3), 240, dtype=np.uint8)
    cv2.rectangle(img, (25, 20), (175, 300), (60, 60, 65), 3)
    cv2.circle(img, (60, 65), 16, (30, 30, 35), -1)
    ok, buf = cv2.imencode('.jpg', img)
    assert ok
    b64 = 'data:image/jpeg;base64,' + base64.b64encode(buf.tobytes()).decode('ascii')

    match_res = scanner_api.api_analyze_six_face_match({
        'operation_mode': 'SELLER',
        'category_code': 'cell phone',
        'declared_model': 'TestPhone',
        'face_names': ['背面'],
        'official_reference_images': {'背面': b64},
        'captured_images': {'背面': b64},
    })
    assert match_res['status'] == 'ok' and '背面' in match_res['faces'], match_res

    save_res = scanner_api.api_save_scan({
        'transaction_id': 'TX_SCAN_HIST_TEST',
        'product_info': {'category_code': 'cell phone', 'declared_model': 'TestPhone'},
        'authenticity_and_completeness': {
            'overall_completeness_score': 92,
            'same_product_verified': True,
            'stage2_global_summary': 'Product Face ID 測試通過',
            'six_face_inspection_log': {'背面': {'final_face_score': 92}},
        },
    })
    assert save_res['status'] == 'ok' and save_res['scan_score'] == 92 and save_res['passed'] is True and save_res['dynamic_ten_percent_delta'] == 10, save_res
    hist = scanner_api.api_scan_history()
    assert hist['status'] == 'ok' and any(h.get('transaction_id') == 'TX_SCAN_HIST_TEST' and h.get('scan_score') == 92 for h in hist['logs']), hist

    print('Step 5: verify_cert', flush=True)
    # 5. Multi-track source certificate verification (offline parsers, regex/checksum gates & queues)
    import cert_verifier
    assert cert_verifier.is_valid_taiwan_tax_id('22099131') is True
    assert cert_verifier.is_valid_taiwan_tax_id('04541302') is True
    assert cert_verifier.is_valid_taiwan_tax_id('12345678') is False

    sample_bsmi_html = (
        '<div id="listContainer"><div class="panel-body listRows">'
        '<div class="row listTitle"><div>證書號碼</div><div>申請人</div><div>商品名稱</div><div>主型式</div><div>申請模式</div><div>證書狀態</div><div>證書期限</div></div>'
        '<div class="row"><div>CI339060573209</div><div>美商蘋果亞洲股份有限公司台灣分公司</div><div>滑鼠</div><div>A3204</div><div>模式二加三</div><div>認可</div><div>116.10.22</div></div>'
        '</div></div>'
    )
    parsed_bsmi = cert_verifier._parse_bsmi_list_container(sample_bsmi_html)
    assert len(parsed_bsmi) == 1 and parsed_bsmi[0]['certificate_no'] == 'CI339060573209' and parsed_bsmi[0]['cert_status'] == '認可', parsed_bsmi

    c_bad = scanner_api.api_verify_cert(
        scanner_api.CertVerifyRequest(cert_type='BSMI', cert_number='INVALID123')
    )
    assert c_bad['status'] == 'rejected', c_bad

    c_tax_bad = scanner_api.api_verify_cert(
        scanner_api.CertVerifyRequest(cert_type='GCIS_TAX_ID', cert_number='12345678')
    )
    assert c_tax_bad['status'] == 'rejected' and c_tax_bad['track'] == 'GCIS_TAX_ID_FORMAT_GATE', c_tax_bad

    c_sgs = scanner_api.api_verify_cert(
        scanner_api.CertVerifyRequest(cert_type='SGS', cert_number='CY-2026-10023')
    )
    assert c_sgs['status'] == 'pending_admin_review', c_sgs

    c_brand = scanner_api.api_verify_cert(
        scanner_api.CertVerifyRequest(cert_type='BRAND_AUTH', cert_number='AUTH-001')
    )
    assert c_brand['status'] == 'pending_admin_review', c_brand

    print('Step 6: ecpay', flush=True)
    ec = scanner_api.api_ecpay_create_order(
        scanner_api.EcpayCreateOrderRequest(
            order_id='ORD-TEST-001',
            total_amount=24900,
            item_name='iPhone 15x1',
        )
    )
    assert ec['status'] == 'ok' and len(ec['params']['CheckMacValue']) == 64, ec
    assert ecpay_sandbox.verify_check_mac_value(ec['params']) is True

    cb_ok = _run_coro_sync(scanner_api.api_ecpay_callback(_MockRequest(ec['params'])))
    assert cb_ok.status_code == 200 and cb_ok.body == b'1|OK', (cb_ok.status_code, cb_ok.body)

    tampered = {**ec['params'], 'TotalAmount': '1'}
    cb_bad = _run_coro_sync(scanner_api.api_ecpay_callback(_MockRequest(tampered)))
    assert cb_bad.status_code == 400 and cb_bad.body == b'0|CheckMacValueError', (
        cb_bad.status_code,
        cb_bad.body,
    )

    print('Step 7: settlement', flush=True)

    # 7. Settlement endpoint (24h 90% fast payout for GOLD, T+15 escrow hold for BLUE)
    settle = scanner_api.api_settlement_run(
        scanner_api.SettlementRunRequest(
            orders=[
                {
                    'id': 'O1',
                    'sellerId': 'S1',
                    'totalAmount': 10000,
                    'shippingStatus': 'shipped',
                    'shippedAt': '2026-12-06T00:00:00Z',
                },
                {
                    'id': 'O2',
                    'sellerId': 'S2',
                    'totalAmount': 5000,
                    'shippingStatus': 'shipped',
                    'shippedAt': '2026-12-06T00:00:00Z',
                },
                {
                    'id': 'O_REFUND',
                    'sellerId': 'S1',
                    'totalAmount': 3000,
                    'shippingStatus': 'returned_refunded',
                    'payoutStatus': 'refunded_to_buyer',
                    'shippedAt': '2026-12-06T00:00:00Z',
                },
            ],
            sellers=[
                {'id': 'S1', 'dailyAvgRevenue90d': 10000, 'fastPayoutUsedToday': 0},
                {'id': 'S2', 'dailyAvgRevenue90d': 1000, 'fastPayoutUsedToday': 0},
            ],
            seller_credit_map={
                'S1': {'light': {'key': 'GOLD'}},
                'S2': {'light': {'key': 'BLUE'}},
            },
            returns=[{'orderId': 'O_REFUND', 'status': 'closed_approved'}],
            simulate_advance_hours=48,
        )
    )
    o1 = next(o for o in settle['orders'] if o['id'] == 'O1')
    o2 = next(o for o in settle['orders'] if o['id'] == 'O2')
    o_ref = next(o for o in settle['orders'] if o['id'] == 'O_REFUND')
    assert o1['payoutStatus'] == 'fast_paid_90' and o1['settledAmount'] == 9000 and o1['heldEscrowAmount'] == 1000, o1
    assert o2['payoutStatus'] == 'held_escrow' and o2['settledAmount'] == 0, o2
    assert o_ref['payoutStatus'] == 'refunded_to_buyer' and o_ref['settledAmount'] == 0 and o_ref['heldEscrowAmount'] == 0, o_ref

    print('Step 8: crawl logs & opinion analyzer', flush=True)
    cl = scanner_api.api_crawl_logs()
    assert cl['status'] == 'ok' and isinstance(cl['logs'], list), cl
    rep = scanner_api.analyze_opinion_batch([
        {'platform': 'PTT', 'url': 'https://www.ptt.cc/1', 'raw_text': '這間賣家出貨快包裝完整推薦', 'rating': None, 'author': 'u1'},
        {'platform': 'Dcard', 'url': 'https://www.dcard.tw/2', 'raw_text': '買回來用兩天一直斷電故障', 'rating': 5, 'author': 'u2'},
        {'platform': 'Threads', 'url': 'https://www.threads.net/3', 'raw_text': '垃圾店去死靠北', 'rating': None, 'author': 'u3'},
        {'platform': '站內評論', 'url': '#r1', 'raw_text': '商品品質優質且與圖片相符', 'rating': 5, 'author': 'u4'},
        {'platform': '站內評論', 'url': '#r2', 'raw_text': '送來的商品與實際不一樣我要的是iphone他給我oppo', 'rating': 1, 'author': 'u5'},
        {'platform': '站內評論', 'url': '#r3', 'raw_text': '送來的商品與實際不一樣我要的是iphone他給我oppo', 'rating': 5, 'author': 'u6'},
        {'platform': '站內評論', 'url': '#r4', 'raw_text': 'asdfgh111111', 'rating': 5, 'author': 'u7'},
    ])
    assert rep['accepted_count'] == 5 and rep['rejected_count'] == 2, rep
    recs = {r['url']: r for r in rep['raw_records']}
    assert recs['#r1']['accepted'] is True and recs['#r1']['polarity'] == 'positive_strong', recs['#r1']
    assert recs['#r2']['accepted'] is True and recs['#r2']['polarity'] == 'negative_severe', recs['#r2']
    assert recs['#r3']['accepted'] is True and recs['#r3']['polarity'] == 'negative_severe', recs['#r3']
    assert recs['#r4']['accepted'] is False, recs['#r4']

    import opinion_crawler
    r_ship = opinion_crawler.classify_opinion_local('運送問題', rating=5)
    assert r_ship['accepted'] is False and '物流' in r_ship['reject_reason'], r_ship
    r_weather = opinion_crawler.classify_opinion_local('今天天氣真好', rating=5)
    assert r_weather['accepted'] is False and '與商品無關' in r_weather['reject_reason'], r_weather
    r_issue = opinion_crawler.classify_opinion_local('這支手機螢幕有問題', rating=5)
    assert opinion_crawler.classify_opinion_local('這支手機螢幕有問題', rating=5)['mismatch_warning'] is True
    r_ok = opinion_crawler.classify_opinion_local('商品品質優質且與圖片相符', rating=5)
    assert r_ok['accepted'] is True and r_ok['polarity'] == 'positive_strong', r_ok

    # Schema v3 sentiment & chatter regression checks
    r_bulge = opinion_crawler.classify_opinion_local('15P電池鼓包撐開螢幕，AC+過期，免費換螢幕+電池', rating=None, is_product_review=True)
    assert r_bulge['accepted'] is True and r_bulge['polarity'] == 'negative_severe' and r_bulge['score'] < 0, r_bulge
    r_drain = opinion_crawler.classify_opinion_local('明明感覺很耗電，Apple支援的檢測可能不一定準', rating=None, is_product_review=True)
    assert r_drain['accepted'] is True and r_drain['polarity'] == 'negative_mild' and r_drain['score'] < 0, r_drain
    r_weak_bat = opinion_crawler.classify_opinion_local('大約2026/2月開始電池明顯蓄電量不是很夠', rating=None, is_product_review=True)
    assert r_weak_bat['accepted'] is True and r_weak_bat['score'] < 0, r_weak_bat
    r_bad_perf = opinion_crawler.classify_opinion_local('可惜續航跟離電效能烙賽，有時候還會挑充電頭', rating=None, is_product_review=True)
    assert r_bad_perf['accepted'] is True and r_bad_perf['score'] < 0, r_bad_perf
    r_no_defect = opinion_crawler.classify_opinion_local('ps.我拿到的這件外套是沒瑕疵的，防水質感很推薦', rating=None, is_product_review=True)
    assert r_no_defect['accepted'] is True and r_no_defect['score'] > 0, r_no_defect
    r_ac_chat = opinion_crawler.classify_opinion_local('心得參考，如果買AC+是預期要保底換電池一次的我認為我', rating=None, is_product_review=True)
    assert r_ac_chat['accepted'] is False and r_ac_chat['score'] == 0.0, r_ac_chat
    r_ins_chat = opinion_crawler.classify_opinion_local('電池都換不到，尤其台灣人習慣就是保險買了沒用到很虧', rating=None, is_product_review=True)
    assert r_ins_chat['accepted'] is False and r_ins_chat['score'] == 0.0, r_ins_chat
    r_q_chat = opinion_crawler.classify_opinion_local('換過電池 防水性有消失嗎', rating=None, is_product_review=True)
    assert r_q_chat['accepted'] is False and r_q_chat['score'] == 0.0, r_q_chat

    assert opinion_crawler._is_article_permalink('https://www.ptt.cc/bbs/MobileComm/search?q=iPhone') is False
    assert opinion_crawler._is_article_permalink('https://www.ptt.cc/bbs/MobileComm/M.1730000001.A.123.html') is True
    assert opinion_crawler._url_matches_domain('https://support.apple.com/zh-tw/111831', 'mobile01.com') is False
    assert opinion_crawler._url_matches_domain('https://www.mobile01.com/topicdetail.php?f=383&t=1', 'mobile01.com') is True
    assert opinion_crawler._extract_targeted_article_body('<div id="main-content">404 - Not Found. 文章已被刪除</div>', 'iPhone 15', 'PTT') is None
    assert opinion_crawler._extract_targeted_article_body('<div id="main-content">今天午餐吃牛肉麵很好吃，湯頭濃郁麵條彈牙推薦大家去試試看</div>', 'iPhone 15', 'PTT') is None
    verified_txt = opinion_crawler._extract_targeted_article_body(
        '<div id="main-content">剛入手 iPhone 15 128G 台灣公司貨開箱實測，鏡頭畫質與電池續航都很滿意，機身質感極佳。</div>',
        'iPhone 15',
        'PTT',
    )
    assert verified_txt is not None and 'iPhone 15' in verified_txt, verified_txt

    ptt_html = (
        '<html><head><title>[心得] iPhone 15 實測 - 看板 MobileComm</title></head><body>'
        '<div id="main-content">'
        '<div class="article-metaline"><span class="article-meta-tag">作者</span><span class="article-meta-value">real_op</span></div>'
        '<div class="article-metaline-right"><span class="article-meta-tag">看板</span><span class="article-meta-value">MobileComm</span></div>'
        '<div class="article-metaline"><span class="article-meta-tag">標題</span><span class="article-meta-value">[心得] iPhone 15 實測</span></div>'
        '<div class="article-metaline"><span class="article-meta-tag">時間</span><span class="article-meta-value">Sun Dec 6 12:00:00 2026</span></div>'
        '第一段：昨天剛拿到 iPhone 15 公司貨，螢幕完全沒有刮痕。\n'
        '第二段：電池健康度 100%，充電速度也穩定，推薦。\n'
        '--\n'
        '※ 發信站: 批踢踢實業坊(ptt.cc)\n'
        '<div class="push"><span class="push-tag">推 </span><span class="push-userid">buyerA</span>'
        '<span class="push-content">: 這間出貨真的快，手機拍照畫質很好</span><span class="push-ipdatetime">12/06 12:15</span></div>'
        '<div class="push"><span class="push-tag">→ </span><span class="push-userid">chatter1</span>'
        '<span class="push-content">: 等17</span><span class="push-ipdatetime">12/06 12:16</span></div>'
        '<div class="push"><span class="push-tag">→ </span><span class="push-userid">chatter2</span>'
        '<span class="push-content">: 換過電池 防水性有消失嗎</span><span class="push-ipdatetime">12/06 12:17</span></div>'
        '<div class="push"><span class="push-tag">→ </span><span class="push-userid">chatter3</span>'
        '<span class="push-content">: 電池都換不到，尤其台灣人習慣就是保險買了沒用到很虧</span><span class="push-ipdatetime">12/06 12:18</span></div>'
        '<div class="push"><span class="push-tag">推 </span><span class="push-userid">chatter4</span>'
        '<span class="push-content">: 同25edge使用者推 手感真的好 但這次17pm去試用感</span><span class="push-ipdatetime">12/06 12:19</span></div>'
        '<div class="push"><span class="push-tag">→ </span><span class="push-userid">chatter_case</span>'
        '<span class="push-content">: 會啊，套殼剛剛好，磁吸殼還不會卡鏡頭</span><span class="push-ipdatetime">12/06 12:19</span></div>'
        '<div class="push"><span class="push-tag">噓 </span><span class="push-userid">buyerB</span>'
        '<span class="push-content">: 充電線沒有附豆腐頭要另外買</span><span class="push-ipdatetime">12/06 12:20</span></div>'
        '<div class="push"><span class="push-tag">推 </span><span class="push-userid">buyerC</span>'
        '<span class="push-content">: 這支電池續航很穩，拍照夜拍畫質也很滿意</span><span class="push-ipdatetime">12/06 12:22</span></div>'
        '</div></body></html>'
    )
    stats_box = {'filtered_irrelevant': 0}
    ptt_recs = opinion_crawler._extract_ptt_verbatim(
        ptt_html,
        'https://www.ptt.cc/bbs/MobileComm/M.1730000001.A.123.html',
        'iPhone 15',
        board='MobileComm',
        stats_out=stats_box,
    )
    assert len(ptt_recs) == 4, ptt_recs
    assert stats_box['filtered_irrelevant'] == 5, stats_box
    assert ptt_recs[0]['comment_type'] == 'article_body' and ptt_recs[0]['floor'] == '主文'
    assert ptt_recs[0]['crawler_schema_version'] == 4
    assert ptt_recs[0]['is_product_review'] is True and len(ptt_recs[0]['evaluated_aspects']) >= 1
    assert ptt_recs[1]['crawler_schema_version'] == 4
    assert ptt_recs[0]['review_summary'] == ptt_recs[0]['raw_text']
    assert ptt_recs[0]['source_title'] == '[心得] iPhone 15 實測'
    assert '第一段：昨天剛拿到 iPhone 15 公司貨' in ptt_recs[0]['raw_text']
    assert '※ 發信站' not in ptt_recs[0]['raw_text'] and '--' not in ptt_recs[0]['raw_text']
    assert '[MobileComm]' not in ptt_recs[0]['raw_text']
    assert ptt_recs[1]['comment_type'] == 'push' and ptt_recs[1]['push_tag'] == '推'
    assert ptt_recs[1]['floor'] == '#1' and ptt_recs[1]['author'] == 'buyerA'
    assert ptt_recs[1]['raw_text'] == '這間出貨真的快，手機拍照畫質很好', ptt_recs[1]
    assert ptt_recs[2]['push_tag'] == '噓' and ptt_recs[2]['raw_text'] == '充電線沒有附豆腐頭要另外買'
    assert opinion_crawler.classify_opinion_local(ptt_recs[2]['raw_text'], is_product_review=True)['score'] < 0
    assert ptt_recs[3]['author'] == 'buyerC' and '電池續航' in ptt_recs[3]['raw_text']

    # Reject Casetify phone-case & [求救] tech-support threads when searching for phone itself
    case_ptt_html = (
        '<html><head><title>[心得] Casetify 接近一年 iphone 15 pro反推 - 看板 iOS</title></head><body>'
        '<div id="main-content">'
        '<div class="article-metaline"><span class="article-meta-tag">標題</span><span class="article-meta-value">[心得] Casetify 接近一年 iphone 15 pro反推</span></div>'
        '去年買給 iPhone 15 Pro 用的手機殼不到半年邊框就變形掉漆，真的很爛。\n'
        '<div class="push"><span class="push-tag">噓 </span><span class="push-userid">u_case</span>'
        '<span class="push-content">: 這家的殼喔 從以前就很多災情</span><span class="push-ipdatetime">12/06 12:31</span></div>'
        '</div></body></html>'
    )
    assert opinion_crawler._extract_ptt_verbatim(
        case_ptt_html,
        'https://www.ptt.cc/bbs/iOS/M.1730000088.A.888.html',
        'iPhone 15',
        board='iOS',
    ) == []

    help_ptt_html = (
        '<html><head><title>[求救] iPhone 15 Pro Max備份170G照片超級慢 - 看板 iOS</title></head><body>'
        '<div id="main-content">'
        '<div class="article-metaline"><span class="article-meta-tag">標題</span><span class="article-meta-value">[求救] iPhone 15 Pro Max備份170G照片超級慢</span></div>'
        '想把 iPhone 15 照片備份出來，結果超慢跑了好幾分鐘請問怎麼辦？\n'
        '</div></body></html>'
    )
    assert opinion_crawler._extract_ptt_verbatim(
        help_ptt_html,
        'https://www.ptt.cc/bbs/iOS/M.1730000077.A.777.html',
        'iPhone 15',
        board='iOS',
    ) == []

    # Verify external 0.2x weighting + <= 2 cap vs 1.0x on-site buyer weighting
    w_ext_rep = opinion_crawler.analyze_opinion_batch(
        [{'platform': '站內評論', 'url': f'#s{i}', 'raw_text': '商品品質優質且與圖片相符', 'rating': 5} for i in range(8)]
        + [{'platform': 'PTT', 'url': f'https://www.ptt.cc/bbs/MobileComm/M.{i}.A.1.html', 'raw_text': '電池過熱災情嚴重', 'rating': None, 'is_product_review': True} for i in range(4)]
    )
    assert w_ext_rep['deduction'] <= 2, w_ext_rep
    assert w_ext_rep['source_weights']['external'] == 0.2 and w_ext_rep['source_weights']['external_deduction_cap'] == 2

    w_site_rep = opinion_crawler.analyze_opinion_batch(
        [{'platform': '站內評論', 'url': f'#sp{i}', 'raw_text': '商品品質優質且與圖片相符', 'rating': 5} for i in range(4)]
        + [{'platform': '站內評論', 'url': f'#sn{i}', 'raw_text': '電池過熱災情嚴重故障', 'rating': 1} for i in range(4)]
    )
    assert w_site_rep['deduction'] >= 6, w_site_rep

    # Reject buying-advice Q&A thread (not genuine product evaluation)
    qa_ptt_html = (
        '<html><head><title>[購機] 預算25k問 iPhone 15 選哪台 - 看板 MobileComm</title></head><body>'
        '<div id="main-content">'
        '<div class="article-metaline"><span class="article-meta-tag">標題</span><span class="article-meta-value">[購機] 預算25k問 iPhone 15 選哪台</span></div>'
        '1.預算範圍/考慮機種：可小捏至25k，原本預定20K買15 plus，工作需求要拿iPhone 15還是16e大家會選誰？\n'
        '<div class="push"><span class="push-tag">→ </span><span class="push-userid">u_qa</span>'
        '<span class="push-content">: 直上16pro max不然等17吧</span><span class="push-ipdatetime">12/06 12:30</span></div>'
        '</div></body></html>'
    )
    qa_recs = opinion_crawler._extract_ptt_verbatim(
        qa_ptt_html,
        'https://www.ptt.cc/bbs/MobileComm/M.1730000099.A.999.html',
        'iPhone 15',
        board='MobileComm',
    )
    assert qa_recs == [], qa_recs

    m01_html = (
        '<html><head><title>iPhone 15 開箱分享 - Mobile01</title></head><body><h1>iPhone 15 開箱分享</h1>'
        '<div class="l-publish"><span class="l-publish__name">lou_op</span>'
        '<div class="l-publish__content">剛開箱 iPhone 15 實機測試完成，機身輕巧螢幕亮度高，整體質感令人滿意。</div>'
        '<span class="o-fNotes">2026-12-06 10:00</span></div>'
        '<div class="l-publish"><span class="l-publish__name">reply_q</span>'
        '<div class="l-publish__content">請問鏡頭模組在夜間拍攝會有耀光嗎？我也想買這支。</div>'
        '<span class="o-fNotes">2026-12-06 10:15</span></div>'
        '<div class="l-publish"><span class="l-publish__name">reply_eval</span>'
        '<div class="l-publish__content">實際用兩週電池續航不錯，拍照畫質也穩定滿意。</div>'
        '<span class="o-fNotes">2026-12-06 10:25</span></div>'
        '</body></html>'
    )
    m01_recs = opinion_crawler._extract_mobile01_verbatim(
        m01_html,
        'https://www.mobile01.com/topicdetail.php?f=383&t=9999999',
        'iPhone 15',
    )
    assert len(m01_recs) == 2, m01_recs
    assert m01_recs[0]['floor'] == '1F' and m01_recs[0]['comment_type'] == 'article_body'
    assert m01_recs[1]['floor'] == '3F' and m01_recs[1]['comment_type'] == 'reply'
    assert m01_recs[1]['raw_text'] == '實際用兩週電池續航不錯，拍照畫質也穩定滿意。'

    print('Step 9: Google Maps cert, forensic vault & cap/revoked settlement', flush=True)
    gm_ok = scanner_api.api_verify_cert(
        scanner_api.CertVerifyRequest(
            cert_type='GOOGLE_MAPS',
            cert_number='https://www.google.com/maps/place/TrustShield+Flagship',
        )
    )
    assert gm_ok['status'] == 'verified' and gm_ok['credit_delta'] == 5, gm_ok

    gm_bad = scanner_api.api_verify_cert(
        scanner_api.CertVerifyRequest(cert_type='GOOGLE_MAPS', cert_number='not-a-maps-url')
    )
    assert gm_bad['status'] == 'rejected', gm_bad

    seal = scanner_api.api_seal_forensic_baseline(
        scanner_api.SealBaselineRequest(
            tx_id='TX_TEST_VAULT_001',
            seller_id='seller-demo-1',
            product_name='Handmade Cup',
            product_type='handmade',
            gps='GPS 25.0330N, 121.5654E',
            moire_passed=True,
            gyro_verified=True,
            scan_score=88,
            captured_images={'整體外觀': b64},
        )
    )
    assert seal['status'] == 'ok' and len(seal['sha256_digest']) == 64, seal
    ver = scanner_api.api_verify_forensic_baseline('TX_TEST_VAULT_001')
    assert ver['status'] == 'ok' and ver['verified'] is True, ver

    settle_guard = scanner_api.api_settlement_run(
        scanner_api.SettlementRunRequest(
            orders=[
                {
                    'id': 'O_REV',
                    'sellerId': 'S_REV',
                    'totalAmount': 5000,
                    'shippingStatus': 'delivered',
                    'deliveredAt': '2026-12-06T00:00:00Z',
                },
                {
                    'id': 'O_CAP',
                    'sellerId': 'S_CAP',
                    'totalAmount': 5000,
                    'shippingStatus': 'delivered',
                    'deliveredAt': '2026-12-06T00:00:00Z',
                },
            ],
            sellers=[
                {'id': 'S_REV', 'dailyAvgRevenue90d': 10000, 'fastPayoutUsedToday': 0, 'fastPayoutRevoked': True},
                {'id': 'S_CAP', 'dailyAvgRevenue90d': 1000, 'fastPayoutUsedToday': 3000, 'fastPayoutRevoked': False},
            ],
            seller_credit_map={
                'S_REV': {'light': {'key': 'GREEN'}},
                'S_CAP': {'light': {'key': 'GOLD'}},
            },
            returns=[],
            simulate_advance_hours=48,
        )
    )
    o_rev = next(o for o in settle_guard['orders'] if o['id'] == 'O_REV')
    o_cap = next(o for o in settle_guard['orders'] if o['id'] == 'O_CAP')
    assert o_rev['payoutStatus'] == 'held_escrow' and o_rev['settledAmount'] == 0, o_rev
    assert o_cap['payoutStatus'] == 'held_escrow' and o_cap['settledAmount'] == 0, o_cap

    print('Step 10: shared cross-browser /api/state persistence round-trip', flush=True)
    h2 = scanner_api.health()
    assert h2.get('state_sync_ready') is True, h2
    backup_bytes = None
    if os.path.isfile(scanner_api.APP_STATE_PATH):
        with open(scanner_api.APP_STATE_PATH, 'rb') as bf:
            backup_bytes = bf.read()
    try:
        sample_state = {
            'users': [{'id': 'u-test-seller', 'role': 'seller'}],
            'sellers': [{'id': 's-test-new', 'name': '新進實測賣家'}],
            'products': [],
        }
        put_res = scanner_api.api_put_state(
            scanner_api.AppStateSyncRequest(state=sample_state, updated_at='2026-12-06T10:00:00Z')
        )
        assert put_res['status'] == 'ok' and put_res['updated_at'] == '2026-12-06T10:00:00Z', put_res
        get_res = scanner_api.api_get_state()
        assert get_res['status'] == 'ok' and get_res['exists'] is True, get_res
        assert get_res['state']['sellers'][0]['name'] == '新進實測賣家', get_res
    finally:
        if backup_bytes is not None:
            with open(scanner_api.APP_STATE_PATH, 'wb') as bf:
                bf.write(backup_bytes)
        elif os.path.isfile(scanner_api.APP_STATE_PATH):
            os.remove(scanner_api.APP_STATE_PATH)

    _watchdog.cancel()
    print('ALL_BACKEND_TESTS_OK')


if __name__ == '__main__':
    main()
