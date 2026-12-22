"""pipeline.grounding — run: .venv-mac/bin/python -m unittest discover -s tests -v"""
from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from pipeline.grounding import filter_entities, is_grounded, looks_like_error_page, norm  # noqa: E402

LISTING = norm("Sorry for inconvenience. Please browse through... Tour packages 10000+ tours. "
               "Jaipur Tour Packages, Golden Triangle, Kaziranga National Park safari, City Palace.")


class Grounding(unittest.TestCase):
    def test_the_real_failure_case(self):
        # Hawa Mahal never occurs in the soft-404 listing -> not grounded,
        # even though the generic word "mahal"/"palace" might appear.
        self.assertFalse(is_grounded("Hawa Mahal", LISTING))
        self.assertTrue(is_grounded("Kaziranga National Park", LISTING))

    def test_phrase_and_token_matching(self):
        t = norm("We visited the Amer Fort at dawn, then Jal-Mahal by the lake.")
        self.assertTrue(is_grounded("Amer Fort", t))
        self.assertTrue(is_grounded("Jal Mahal", t))            # punctuation-insensitive
        self.assertFalse(is_grounded("Amber Fort", t))          # different name, not grounded
        self.assertFalse(is_grounded("Fort", norm("Hampi bazaar")))

    def test_whole_words_only(self):
        self.assertFalse(is_grounded("Ram", norm("the program started")))

    def test_generic_only_names_need_the_phrase(self):
        self.assertTrue(is_grounded("City Palace", LISTING))
        self.assertFalse(is_grounded("City Palace", norm("the palace in the old city")))

    def test_diacritics(self):
        self.assertTrue(is_grounded("Kālī Temple", norm("Kali Temple at dusk")))

    def test_filter_entities_uses_any_name_variant(self):
        ents = [
            {"raw_name": "Hawa Mahal", "normalized_name": "Hawa Mahal"},
            {"raw_name": "Kaziranga NP", "normalized_name": "Kaziranga National Park"},
        ]
        kept, dropped = filter_entities(ents, "... Kaziranga National Park safari ...")
        self.assertEqual([e["raw_name"] for e in kept], ["Kaziranga NP"])
        self.assertEqual(dropped, ["Hawa Mahal"])

    def test_transliteration_variants_found_in_real_data(self):
        cases = [
            ("Airavatesvara Temple", "the Airavateswara temple at Darasuram"),
            ("Athirappilly Falls", "Athirapalli falls are 60 km away"),
            ("Chowmohalla Palace", "visit Chowmahalla palace"),
            ("Kudremukha National Park", "Kudremukh national park"),
            ("Fateprakash Palace", "the Fatepraksh palace hotel"),
            ("Padmanabha Swamy Temple", "Padmanabhaswamy Temple in Thiruvananthapuram"),
            ("Jigar Thanda", "try the jigarthanda near the temple"),
            ("Queen's Bath", "the Queens Bath is a large"),
            ("Akbar's Tomb", "Akbar&#039;s Tomb at Sikandra"),        # entity left in stored blog text
        ]
        for name, text in cases:
            with self.subTest(name=name):
                self.assertTrue(is_grounded(name, text))

    def test_fuzz_does_not_rescue_real_failures(self):
        self.assertFalse(is_grounded("Hawa Mahal", "we have a mahal tour"))      # 'hv' too short to fuzz
        self.assertFalse(is_grounded("Trimbakeshwar Temple", "Rishikesh temples on the Ganges"))
        self.assertFalse(is_grounded("Varanasi", "Karam is a harvest festival of Jharkhand"))

    def test_error_pages(self):
        self.assertTrue(looks_like_error_page("Tour My India\n# Sorry for inconvenience. Please browse"))
        self.assertTrue(looks_like_error_page("Oops! 404 Not Found"))
        self.assertFalse(looks_like_error_page("Bihu is the harvest festival of Assam, celebrated in April."))


if __name__ == "__main__":
    unittest.main()
