from fastapi import APIRouter, Depends, Query
from sqlalchemy import text
from sqlalchemy.orm import Session as DBSession

from src.api.schemas.edgar import EdgarCompany, EdgarFiltersResponse
from src.db.session import get_db

router = APIRouter(prefix="/edgar", tags=["EDGAR"])


@router.get("/companies", response_model=list[EdgarCompany])
def search_companies(
    q: str = Query(default="", max_length=120),
    limit: int = Query(default=15, ge=1, le=50),
    db: DBSession = Depends(get_db),
):
    term = q.strip()
    if term:
        stmt = text(
            """
            SELECT DISTINCT ON (cik) cik, name, sic
            FROM sub
            WHERE cik IS NOT NULL
              AND name IS NOT NULL
              AND (name ILIKE :pattern OR CAST(cik AS TEXT) LIKE :cik_pattern)
            ORDER BY cik, filed DESC NULLS LAST
            LIMIT :limit
            """
        )
        rows = db.execute(
            stmt,
            {"pattern": f"%{term}%", "cik_pattern": f"%{term}%", "limit": limit},
        ).fetchall()
    else:
        stmt = text(
            """
            SELECT DISTINCT ON (cik) cik, name, sic
            FROM sub
            WHERE cik IS NOT NULL AND name IS NOT NULL
            ORDER BY cik, filed DESC NULLS LAST
            LIMIT :limit
            """
        )
        rows = db.execute(stmt, {"limit": limit}).fetchall()

    return [
        EdgarCompany(cik=str(row.cik).zfill(10), name=row.name, sic=row.sic)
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
