from sqlalchemy import BigInteger, Float, Index, Integer, SmallInteger, Text
from sqlalchemy.orm import Mapped, mapped_column

from src.db.session import Base


class Sub(Base):
    __tablename__ = "sub"

    adsh: Mapped[str] = mapped_column(Text, primary_key=True)
    cik: Mapped[int | None] = mapped_column(BigInteger)
    name: Mapped[str | None] = mapped_column(Text)
    sic: Mapped[int | None] = mapped_column(Integer)
    countryba: Mapped[str | None] = mapped_column(Text)
    stprba: Mapped[str | None] = mapped_column(Text)
    cityba: Mapped[str | None] = mapped_column(Text)
    zipba: Mapped[str | None] = mapped_column(Text)
    bas1: Mapped[str | None] = mapped_column(Text)
    bas2: Mapped[str | None] = mapped_column(Text)
    baph: Mapped[str | None] = mapped_column(Text)
    countryma: Mapped[str | None] = mapped_column(Text)
    stprma: Mapped[str | None] = mapped_column(Text)
    cityma: Mapped[str | None] = mapped_column(Text)
    zipma: Mapped[str | None] = mapped_column(Text)
    mas1: Mapped[str | None] = mapped_column(Text)
    mas2: Mapped[str | None] = mapped_column(Text)
    countryinc: Mapped[str | None] = mapped_column(Text)
    stprinc: Mapped[str | None] = mapped_column(Text)
    ein: Mapped[str | None] = mapped_column(Text)
    former: Mapped[str | None] = mapped_column(Text)
    changed: Mapped[str | None] = mapped_column(Text)
    afs: Mapped[str | None] = mapped_column(Text)
    wksi: Mapped[int | None] = mapped_column(SmallInteger)
    fye: Mapped[str | None] = mapped_column(Text)
    form: Mapped[str | None] = mapped_column(Text)
    period: Mapped[str | None] = mapped_column(Text)
    fy: Mapped[int | None] = mapped_column(SmallInteger)
    fp: Mapped[str | None] = mapped_column(Text)
    filed: Mapped[str | None] = mapped_column(Text)
    accepted: Mapped[str | None] = mapped_column(Text)
    prevrpt: Mapped[int | None] = mapped_column(SmallInteger)
    detail: Mapped[int | None] = mapped_column(SmallInteger)
    instance: Mapped[str | None] = mapped_column(Text)
    nciks: Mapped[int | None] = mapped_column(SmallInteger)
    aciks: Mapped[str | None] = mapped_column(Text)

    __table_args__ = (
        Index("idx_sub_cik", "cik"),
        Index("idx_sub_period", "fy", "fp"),
    )


class Tag(Base):
    __tablename__ = "tag"

    tag: Mapped[str] = mapped_column(Text, primary_key=True)
    version: Mapped[str] = mapped_column(Text, primary_key=True)
    custom: Mapped[int | None] = mapped_column(SmallInteger)
    abstract: Mapped[int | None] = mapped_column(SmallInteger)
    datatype: Mapped[str | None] = mapped_column(Text)
    iord: Mapped[str | None] = mapped_column(Text)
    crdr: Mapped[str | None] = mapped_column(Text)
    tlabel: Mapped[str | None] = mapped_column(Text)
    doc: Mapped[str | None] = mapped_column(Text)


_SQLITE_PK = BigInteger().with_variant(Integer(), "sqlite")


class Num(Base):
    __tablename__ = "num"

    id: Mapped[int] = mapped_column(_SQLITE_PK, primary_key=True, autoincrement=True)
    adsh: Mapped[str] = mapped_column(Text, nullable=False)
    tag: Mapped[str] = mapped_column(Text, nullable=False)
    version: Mapped[str] = mapped_column(Text, nullable=False)
    ddate: Mapped[str] = mapped_column(Text, nullable=False)
    qtrs: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    uom: Mapped[str] = mapped_column(Text, nullable=False)
    segments: Mapped[str | None] = mapped_column(Text)
    coreg: Mapped[str | None] = mapped_column(Text)
    value: Mapped[float | None] = mapped_column(Float)
    footnote: Mapped[str | None] = mapped_column(Text)

    __table_args__ = (
        Index("idx_num_adsh_tag", "adsh", "tag", "version"),
        Index("idx_num_tag_ddate", "tag", "ddate"),
    )


class Pre(Base):
    __tablename__ = "pre"

    id: Mapped[int] = mapped_column(_SQLITE_PK, primary_key=True, autoincrement=True)
    adsh: Mapped[str] = mapped_column(Text, nullable=False)
    report: Mapped[int] = mapped_column(Integer, nullable=False)
    line: Mapped[int] = mapped_column(Integer, nullable=False)
    stmt: Mapped[str | None] = mapped_column(Text)
    inpth: Mapped[int | None] = mapped_column(SmallInteger)
    rfile: Mapped[str | None] = mapped_column(Text)
    tag: Mapped[str] = mapped_column(Text, nullable=False)
    version: Mapped[str] = mapped_column(Text, nullable=False)
    plabel: Mapped[str | None] = mapped_column(Text)
    negating: Mapped[int | None] = mapped_column(SmallInteger)

    __table_args__ = (
        Index("idx_pre_adsh_stmt", "adsh", "stmt", "report", "line"),
    )
