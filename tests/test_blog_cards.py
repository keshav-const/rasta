"""Card-list pages (one attraction per card) keep every card, not just the intro."""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "scripts"))
import ingest_blog as b  # noqa: E402

CARD = ('<div class="content-card"><h3 class="card-heading">{n}. Place {n}</h3>'
        '<span class="objective">Lake</span><p class="card-text">Built in the 11th century by a king.</p></div>')


class CardList(unittest.TestCase):
    def test_cards_become_text(self):
        html = "<html><title>T</title><body>" + "".join(CARD.format(n=i) for i in range(1, 7)) + "</body></html>"
        title, text = b.html_to_text(html)
        self.assertEqual(title, "T")
        self.assertIn("6. Place 6 (Lake)\nBuilt in the 11th century", text)
        self.assertEqual(text.count("Place "), 6)

    def test_few_cards_fall_through(self):
        self.assertEqual(b._card_list_text("<div class='content-card'><h3 class='card-heading'>x</h3></div>"), "")


if __name__ == "__main__":
    unittest.main()
