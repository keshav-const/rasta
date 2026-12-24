"""India's official boundary: what the geocoders accept and the state map assigns."""
import unittest

from pipeline.india_boundary import in_india, locate


class OfficialBoundary(unittest.TestCase):
    def test_disputed_areas_are_india(self):
        self.assertEqual(locate(34.37, 73.47)[0], "Jammu & Kashmir")  # Muzaffarabad, PoK
        self.assertEqual(locate(35.92, 74.31)[0], "Ladakh")           # Gilgit
        self.assertEqual(locate(35.0, 79.5)[0], "Ladakh")             # Aksai Chin

    def test_neighbours_are_not(self):
        for lat, lon in [(31.58, 74.32), (24.89, 91.87), (27.71, 85.32), (27.47, 89.64),
                         (9.66, 80.01), (29.65, 91.10), (16.80, 96.15)]:  # Lahore … Yangon
            self.assertFalse(in_india(lat, lon), (lat, lon))

    def test_lakshadweep_islands(self):
        self.assertEqual(locate(10.85, 72.19), ("Lakshadweep", False))  # Agatti
        self.assertEqual(locate(10.94, 72.29)[0], "Lakshadweep")        # Bangaram
        self.assertEqual(locate(10.78, 72.53)[0], "Lakshadweep")        # Pitti, ~30 km out

    def test_offshore_margins(self):
        self.assertEqual(locate(14.02, 74.33), ("Karnataka", True))   # Netrani island
        self.assertFalse(in_india(9.08, 79.72))                       # Talaimannar, Sri Lanka
        self.assertFalse(in_india(14.10, 93.36))                      # Coco Islands, Myanmar


if __name__ == "__main__":
    unittest.main()
