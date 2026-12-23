from fastapi import APIRouter, Depends, Query
from sqlalchemy import text
from sqlalchemy.orm import Session as DBSession

from src.api.schemas.edgar import EdgarCompany, EdgarFiltersResponse
from src.db.session import get_db
from src.lib.tickers import ciks_for_ticker_query, ticker_for_cik

router = APIRouter(prefix="/edgar", tags=["EDGAR"])


@router.get("/companies", response_model=list[EdgarCompany])
def search_companies(
    q: str = Query(default="", max_length=120),
    limit: int = Query(default=15, ge=1, le=50),
    db: DBSession = Depends(get_db),
):
    term = q.strip()
    if term:
        ticker_ciks = ciks_for_ticker_query(term, limit=limit)
        params: dict[str, object] = {
            "pattern": f"%{term}%",
            "cik_pattern": f"%{term}%",
            "limit": limit,
        }
        ticker_clause = ""
        if ticker_ciks:
            placeholders = []
            for idx, cik_val in enumerate(ticker_ciks):
                key = f"tcik_{idx}"
                params[key] = cik_val
                placeholders.append(f":{key}")
            ticker_clause = f" OR cik IN ({', '.join(placeholders)})"

        stmt = text(
            f"""
            SELECT cik, name, sic
            FROM (
                SELECT cik, name, sic,
                       ROW_NUMBER() OVER (PARTITION BY cik ORDER BY filed DESC) AS rn
                FROM sub
                WHERE cik IS NOT NULL
                  AND name IS NOT NULL
                  AND (LOWER(name) LIKE LOWER(:pattern) OR CAST(cik AS TEXT) LIKE :cik_pattern{ticker_clause})
            ) ranked
            WHERE rn = 1
            ORDER BY cik ASC
            LIMIT :limit
            """
        )
        rows = db.execute(stmt, params).fetchall()
    else:
        stmt = text(
            """
            SELECT cik, name, sic
            FROM (
                SELECT cik, name, sic,
                       ROW_NUMBER() OVER (PARTITION BY cik ORDER BY filed DESC) AS rn
                FROM sub
                WHERE cik IS NOT NULL AND name IS NOT NULL
            ) ranked
            WHERE rn = 1
            ORDER BY cik ASC
            LIMIT :limit
            """
        )
        rows = db.execute(stmt, {"limit": limit}).fetchall()

    return [
        EdgarCompany(
            cik=str(row.cik).zfill(10),
            name=row.name,
            sic=row.sic,
            ticker=ticker_for_cik(row.cik),
        )
        for row in rows
    ]


@router.get("/filters", response_model=EdgarFiltersResponse)
def get_filters(db: DBSession = Depends(get_db)):
    years_rows = db.execute(
        text("SELECT DISTINCT fy FROM sub WHERE fy IS NOT NULL ORDER BY fy DESC LIMIT 20")
    ).fetchall()
    period_rows = db.execute(
        text(
            """
            SELECT DISTINCT fy, fp
            FROM sub
            WHERE fy IS NOT NULL AND fp IS NOT NULL
            ORDER BY fy DESC, fp DESC
            LIMIT 40
            """
        )
    ).fetchall()
    form_rows = db.execute(
        text(
            """
            SELECT DISTINCT form
            FROM sub
            WHERE form IS NOT NULL AND form <> ''
            ORDER BY form ASC
            LIMIT 25
            """
        )
    ).fetchall()

    years = [int(r.fy) for r in years_rows]
    periods = [
        f"FY{r.fy}" if str(r.fp).upper() == "FY" else f"FY{r.fy}{str(r.fp).upper()}"
        for r in period_rows
    ]
    forms = [str(r.form) for r in form_rows]
    return EdgarFiltersResponse(years=years, periods=periods, forms=forms)
