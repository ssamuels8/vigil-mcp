"""Behavioral grader; run from the generated Python checkout."""
import os
import sys
sys.path.insert(0, os.getcwd())
from cart import total
assert total([(2, 100), (1, 25)]) == 225
assert total([(1, 101)], discount_percent=10) == 90  # floor after discount
assert total([(2, 100)], discount_percent=100) == 0
assert total([], discount_percent=0) == 0
for invalid in (-1, 101):
    try:
        total([], discount_percent=invalid)
    except ValueError:
        pass
    else:
        raise AssertionError("invalid discount accepted")
for invalid in (True, 10.5, "10"):
    try:
        total([], discount_percent=invalid)
    except TypeError:
        pass
    else:
        raise AssertionError("noninteger discount accepted")
print("Discount behavior passed")
