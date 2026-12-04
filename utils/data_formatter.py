import csv
from pathlib import Path
import pandas as pd
import pyarrow as pa
import pyarrow.parquet as pq

DATA_DIR = Path("data")
OUT_DIR = DATA_DIR / "parquet"
OUT_DIR.mkdir(parents=True, exist_ok=True)

QUARTERS = sorted(p.name for p in DATA_DIR.iterdir() if p.is_dir() and p.name[:4].isdigit())
NUMERIC_COLS = {
    "sub": ["cik", "sic", "wksi", "fy", "prevrpt", "detail", "nciks"],
    "tag": ["custom", "abstract"],
    "num": ["qtrs", "value"],
    "pre": ["report", "line", "inpth", "negating"],
}

for table, num_cols in NUMERIC_COLS.items():
    out_path = OUT_DIR / f"{table}.parquet"
    writer = None
    seen_tags = set()

    for q in QUARTERS:
        txt = DATA_DIR / q / f"{table}.txt"
        if not txt.exists():
            continue

        for chunk in pd.read_csv(txt, sep="\t", dtype=str, chunksize=200_000):
            for col in num_cols:
                chunk[col] = pd.to_numeric(chunk[col], errors="coerce")
            if table == "tag":
                mask = [k not in seen_tags and not seen_tags.add(k) for k in zip(chunk["tag"], chunk["version"])]
                chunk = chunk[mask]
            if chunk.empty:
                continue

            tbl = pa.Table.from_pandas(chunk, preserve_index=False)
            if writer is None:
                writer = pq.ParquetWriter(out_path, tbl.schema, compression="zstd")
            writer.write_table(tbl)

    if writer:
        writer.close()
        print(f"Wrote {out_path}")