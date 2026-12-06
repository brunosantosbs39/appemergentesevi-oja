from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException

from backend.service_funds import require_publication_balance


def test_insufficient_balance_returns_values_without_reserving():
    import asyncio
    db = SimpleNamespace(pix_balances=AsyncMock())
    db.pix_balances.find_one.return_value = {"available_cents": 2500}
    with pytest.raises(HTTPException) as caught:
        asyncio.run(require_publication_balance(db, "contratante-teste", 10000))
    assert caught.value.status_code == 409
    assert caught.value.detail == {
        "code": "insufficient_request_balance",
        "available_cents": 2500,
        "required_cents": 10000,
    }
    db.pix_balances.find_one.assert_awaited_once_with({"_id": "contratante-teste"}, {"available_cents": 1})
    db.pix_balances.update_one.assert_not_called()


@pytest.mark.parametrize("row, required, passes", [
    (None, 10000, False),
    ({"available_cents": 10000}, 10000, True),
    ({"available_cents": 10001}, 10000, True),
    (None, 0, True),
])
def test_balance_boundaries(row, required, passes):
    import asyncio
    db = SimpleNamespace(pix_balances=AsyncMock())
    db.pix_balances.find_one.return_value = row
    check = require_publication_balance(db, "contratante-teste", required)
    if passes:
        asyncio.run(check)
    else:
        with pytest.raises(HTTPException):
            asyncio.run(check)
    if not required:
        db.pix_balances.find_one.assert_not_called()
