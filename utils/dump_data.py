import io
import sys
from pathlib import Path

import pyarrow.parquet as pq
from sqlalchemy import Integer

ROOT_DIR = Path(__file__).resolve().parents[1]
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from src.db import Base, engine  # noqa: E402
from src.model import Num, Pre, Sub, Tag  # noqa: E402

PARQUET_DIR = ROOT_DIR / "data" / "parquet"
MODELS = [Sub, Tag, Num, Pre]


def copy_parquet_to_pg(cur, model, parquet_path: Path, batch_size: int = 100_000) -> None:
    table_name = model.__tablename__
    int_cols = {
        col.name
        for col in model.__table__.columns
        if isinstance(col.type, Integer)
    }
    pf = pq.ParquetFile(parquet_path)
    cols = ", ".join(pf.schema_arrow.names)
    copy_sql = f"COPY {table_name} ({cols}) FROM STDIN WITH (FORMAT CSV, NULL '')"

    for batch in pf.iter_batches(batch_size=batch_size):
        df = batch.to_pandas()
        for col in int_cols & set(df.columns):
            df[col] = df[col].astype("Int64")
        buf = io.StringIO()
        df.to_csv(buf, index=False, header=False, na_rep="")
        buf.seek(0)
        cur.copy_expert(copy_sql, buf)


def main() -> None:
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)

    # Defer secondary index creation until after bulk COPY for faster loads
    indexes = [idx for model in MODELS for idx in model.__table__.indexes]
    with engine.begin() as conn:
        for idx in indexes:
            idx.drop(bind=conn)

    raw_conn = engine.raw_connection()
    try:
        with raw_conn.cursor() as cur:
            for model in MODELS:
                table_name = model.__tablename__
                parquet_path = PARQUET_DIR / f"{table_name}.parquet"
                if not parquet_path.exists():
                    print(f"Skipping {table_name}: {parquet_path} not found")
                    continue
                print(f"Loading {table_name}...")
                copy_parquet_to_pg(cur, model, parquet_path)
        raw_conn.commit()
    finally:
        raw_conn.close()

    print("Creating indexes...")
    with engine.begin() as conn:
        for idx in indexes:
            idx.create(bind=conn)

    print("Done!")


if __name__ == "__main__":
    main()
