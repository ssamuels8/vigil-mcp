import unittest
from cart import total


class CartTests(unittest.TestCase):
    def test_empty(self):
        self.assertEqual(total([]), 0)

    def test_rows(self):
        self.assertEqual(total([(2, 100), (1, 25)]), 225)

    def test_invalid(self):
        with self.assertRaises(ValueError):
            total([(-1, 100)])
        with self.assertRaises(TypeError):
            total([(True, 100)])


if __name__ == "__main__":
    unittest.main()
