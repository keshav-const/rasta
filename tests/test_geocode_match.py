"""Wikipedia geocoding only accepts an article that is ABOUT the place (geocode_pois._title_matches)."""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "scripts", "hackathon_export"))
import geocode_pois as g  # noqa: E402


class TitleMatch(unittest.TestCase):
    def test_same_place(self):
        self.assertTrue(g._title_matches("Rajiv Lochan Temple", "Rajiv Lochan Temple", "Rajim"))
        self.assertTrue(g._title_matches("Khanqah-e-Moula", "Khanqah-e-Mu'alla", "Srinagar"))
        self.assertTrue(g._title_matches("Kohima Second World War Cemetery", "Kohima War Cemetery", "Kohima"))
        self.assertTrue(g._title_matches("Sun Temple", "Sun Temple (Konark)", "Konark"))

    def test_related_pages_rejected(self):
        self.assertFalse(g._title_matches("Rajiv Lochan Temple", "Rajim", "Rajim"))
        self.assertFalse(g._title_matches("Kohima Second World War Cemetery", "Battle of Kohima", "Kohima"))
        self.assertFalse(g._title_matches("Bhartrihari Caves", "Ancient monuments in Ujjain", "Ujjain"))
        self.assertFalse(g._title_matches("Kankali Mata Temple", "List of Hindu temples in Bihar", "Darbhanga"))
        self.assertFalse(g._title_matches("Rupi Bhaba Wildlife Sanctuary", "Bhaba Pass", "Kinnaur"))
        self.assertFalse(g._title_matches("Kankali Mata Temple", "Darbhanga district", "Darbhanga"))
        self.assertFalse(g._title_matches("Ram Temple", "Rama Temple", "Ayodhya"))  # short: may be two shrines


class Rounds(unittest.TestCase):
    def test_each_miss_reaches_every_provider(self):
        asked = []
        provs = [g.Provider(n, None, 0) for n in ("a", "b", "c")]
        for p in provs:
            p.locate = (lambda name: (lambda *a: asked.append((name, a[0])) or None))(p.name)
        pois = [{"id": i, "name": f"p{i}", "city_name": "x", "city": "x", "anchor": None} for i in range(4)]
        misses = pois
        for _ in provs:
            misses = g.run_round(provs, misses)
        self.assertEqual(len(misses), 4)
        for i in range(4):
            self.assertEqual(sorted(n for n, q in asked if q == f"p{i}"), ["a", "b", "c"])
        self.assertEqual(len(g.run_round(provs, misses)), 4)  # exhausted ones stay misses


class Breaker(unittest.TestCase):
    def test_failing_host_is_switched_off(self):
        from unittest import mock
        g._fails.clear(); g._down.clear()
        with mock.patch.object(g.http, "get_json", side_effect=ConnectionError("refused")) as m:
            for _ in range(5):
                self.assertIsNone(g._get("https://photon.komoot.io/api/", {}))
        self.assertEqual(m.call_count, g.BREAKER_FAILS)  # later calls never reach the network
        self.assertTrue(g.Provider("photon", None, 0).down)
        self.assertFalse(g.Provider("nominatim", None, 0).down)
        g._down.clear(); g._fails.clear()


if __name__ == "__main__":
    unittest.main()
