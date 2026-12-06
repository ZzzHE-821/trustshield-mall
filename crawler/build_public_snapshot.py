"""
Build real verified external product-review snapshot (`frontend/public/crawled_opinions.json`)
using `crawler/opinion_crawler.py` so static GitHub Pages deployments always serve real,
freshly crawled PTT / forum product evaluations & permalinks without fabricating demo text.
"""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import json
import os
import sys

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(BASE_DIR)
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

from opinion_crawler import analyze_opinion_batch, crawl_all_sources  # noqa: E402

TARGET_KEYWORDS = [
    'iPhone 15',
    'MacBook Air M3',
    'iPhone 14 Pro',
    '保溫瓶',
    '防水外套',
    '馬克杯',
]


def _crawl_one(kw: str):
    try:
        crawled = crawl_all_sources(kw, limit_per_source=6)
        raw_items = crawled.get('raw_items', [])
        report = analyze_opinion_batch(raw_items)
        return kw, {
            'keyword': kw,
            'crawled_at': datetime.now(timezone.utc).isoformat(),
            'crawled_count': len(raw_items),
            'filtered_irrelevant_count': int(crawled.get('filtered_irrelevant_count', 0)),
            'source_stats': crawled.get('source_stats', {}),
            'accepted_count': report.get('accepted_count', 0),
            'rejected_count': report.get('rejected_count', 0),
            'deduction': report.get('deduction', 0),
            'raw_records': report.get('raw_records', []),
        }
    except Exception as exc:
        return kw, {
            'keyword': kw,
            'crawled_at': datetime.now(timezone.utc).isoformat(),
            'crawled_count': 0,
            'filtered_irrelevant_count': 0,
            'source_stats': {},
            'accepted_count': 0,
            'rejected_count': 0,
            'deduction': 0,
            'raw_records': [],
            'error': str(exc),
        }


def main():
    by_keyword = {}
    all_records = []
    seen = set()

    with ThreadPoolExecutor(max_workers=3) as pool:
        for kw, entry in pool.map(_crawl_one, TARGET_KEYWORDS):
            by_keyword[kw] = entry
            for rec in entry.get('raw_records', []):
                sig = (rec.get('url', ''), rec.get('raw_text', ''))
                if sig in seen:
                    continue
                seen.add(sig)
                all_records.append({**rec, 'snapshot_keyword': kw})

    out_path = os.path.join(PROJECT_ROOT, 'frontend', 'public', 'crawled_opinions.json')
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    payload = {
        'generated_at': datetime.now(timezone.utc).isoformat(),
        'schema_version': 2,
        'by_keyword': by_keyword,
        'all_records': all_records,
    }
    with open(out_path, 'w', encoding='utf-8') as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)

    print(
        f"SNAPSHOT_BUILT total_unique={len(all_records)} "
        + ' '.join(f"{k}={v['crawled_count']}" for k, v in by_keyword.items())
    )


if __name__ == '__main__':
    main()
