import sys
from yt_dlp import YoutubeDL

QUERIES = [
    "Bandipur Nagarhole wildlife safari Karnataka",
    "Dandeli Anshi tiger reserve nature Karnataka",
    "Valley of Flowers Uttarakhand trek nature",
    "Chopta Tungnath Deoria Tal Uttarakhand offbeat",
    "Munsiyari Binsar Kumaon offbeat Uttarakhand",
    "Tirthan Valley Jibhi Himachal offbeat travel",
    "Spiti Kaza Chitkul Kalpa offbeat Himachal",
    "Agumbe rainforest Western Ghats Karnataka",
    "Gandikota grand canyon of India Andhra Pradesh",
    "Lonar crater lake Maharashtra",
    "Kaas Plateau flowers Satara Maharashtra",
    "Tarkarli Malvan Konkan offbeat beach Maharashtra",
    "Chikhaldara Melghat tiger reserve Maharashtra",
    "Chilika lake Odisha dolphins birds",
    "Daringbadi Odisha hill station offbeat",
    "Cherrapunji Nongriat living root bridge Meghalaya",
    "Dawki Shnongpdeng Meghalaya offbeat",
    "Khonoma Dzukou valley Nagaland offbeat",
    "Mechuka Arunachal Pradesh offbeat travel",
    "Keoladeo Bharatpur bird sanctuary Rajasthan",
    "Eravikulam Munnar Nilgiri tahr national park Kerala",
    "Vagamon Gavi Kerala offbeat nature",
    "Great Himalayan National Park Tirthan wildlife",
    "Kuno national park cheetah Madhya Pradesh",
    "Satkosia Bhitarkanika Odisha wildlife",
]
N = 2
seen = set()
urls = []
opts = {"quiet": True, "no_warnings": True, "extract_flat": True, "skip_download": True}
with YoutubeDL(opts) as ydl:
    for q in QUERIES:
        try:
            info = ydl.extract_info(f"ytsearch{N}:{q}", download=False)
            for e in (info or {}).get("entries", []) or []:
                vid = e.get("id")
                dur = e.get("duration") or 0
                if not vid or vid in seen:
                    continue
                if dur and (dur < 90 or dur > 2400):
                    continue
                seen.add(vid)
                urls.append(f"https://youtu.be/{vid}")
            print(f"[ok] {q} -> {len(urls)} total", file=sys.stderr)
        except Exception as ex:
            print(f"[skip] {q}: {ex}", file=sys.stderr)

out = "/Users/admin/Downloads/ts/scripts/batches/frontier8_videos.txt"
with open(out, "w") as f:
    f.write("# Round-10 \"frontier8\" video batch — YouTube, curated via yt-dlp ytsearch 2026-11-25.\n")
    f.write("# Wildlife / nature / offbeat tier-2/3: parks, sanctuaries, untouched towns. run.py dedups.\n")
    f.write("# Run:  bash scripts/run_batch.sh video scripts/batches/frontier8_videos.txt\n")
    for u in urls:
        f.write(u + "\n")
print(f"WROTE {len(urls)} -> {out}")
