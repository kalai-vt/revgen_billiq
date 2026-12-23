from sqlalchemy import literal
from sqlalchemy.sql.elements import ColumnElement, SQLColumnExpression


def product_search_pattern(query: str) -> str:
    escaped = query.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


def product_name_shortcut(name: SQLColumnExpression[str], query: str) -> ColumnElement[bool] | None:
    """Match ordered letters starting at a word boundary, e.g. wm in Fresh Watermelon."""
    if not 2 <= len(query) <= 12 or not query.isalpha():
        return None
    return (literal(" ") + name).ilike("% " + "%".join(query) + "%")
