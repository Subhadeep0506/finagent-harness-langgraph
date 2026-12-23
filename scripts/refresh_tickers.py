"""Refresh local Ticker -> CIK snapshot from SEC EDGAR company_tickers.json."""

import argparse
import json
from pathlib import Path

import httpx

SEC_TICKERS_URL = "https://www.sec.gov/files/company_tickers.json"


def refresh_tickers(output: Path, user_agent: str) -> int:
    headers = {"User-Agent": user_agent, "Accept": "application/json"}
    resp = httpx.get(SEC_TICKERS_URL, headers=headers, timeout=30.0)
    resp.raise_for_status()
    raw = resp.json()

    mapping: dict[str, dict[str, str]] = {}
    for entry in raw.values():
        if not isinstance(entry, dict):
            continue
        ticker = str(entry.get("ticker") or "").strip().upper()
        cik_str = entry.get("cik_str")
        title = str(entry.get("title") or "").strip()
        if ticker and cik_str is not None:
            mapping[ticker] = {
                "cik": str(cik_str).zfill(10),
                "title": title,
            }

    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(mapping, indent=2), encoding="utf-8")
    return len(mapping)


def main() -> None:
    parser = argparse.ArgumentParser(description="Refresh SEC company_tickers.json snapshot.")
    parser.add_argument(
        "--output",
        type=Path,
        default=Path(".storage/company_tickers.json"),
        help="Destination JSON path (defaults to .storage/company_tickers.json).",
    )
    parser.add_argument(
        "--user-agent",
        default="finqa-harness/0.1 research@example.com",
        help="SEC-compliant User-Agent header.",
    )
    args = parser.parse_args()
    count = refresh_tickers(args.output, args.user_agent)
    print(f"Wrote {count} tickers to {args.output}")


if __name__ == "__main__":
    main()
