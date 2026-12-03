"""Small dependency-free checkout used only as an experiment fixture."""


def total(items):
    """Return the total of (quantity, integer unit price) rows."""
    value = 0
    for quantity, unit_price in items:
        if type(quantity) is not int or type(unit_price) is not int:
            raise TypeError("quantity and price must be integers")
        if quantity < 0 or unit_price < 0:
            raise ValueError("quantity and price must be nonnegative")
        value += quantity * unit_price
    return value
