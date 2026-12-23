from pydantic import BaseModel


class EdgarCompany(BaseModel):
    cik: str
    name: str
    sic: int | None = None
    ticker: str | None = None


class EdgarFiltersResponse(BaseModel):
    years: list[int]
    periods: list[str]
    forms: list[str]
