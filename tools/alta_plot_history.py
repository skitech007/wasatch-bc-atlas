"""Save Alta's mid-mountain study plot record (new snow and water per day) for tools/snow_ratio.py.

alta.com/weather shows the current season's days in the page's own data (window.Alta), and its season
picker loads earlier seasons from the site. This opens the page in a headless browser and asks for
each season the way the picker does, one at a time with a pause, and saves them to
tools/.cache/alta_plot/<season>.json. The cache is git-ignored: the numbers are Alta's, so only the
table worked out from them goes in the repo.

Needs Playwright (pip install playwright && python3 -m playwright install chromium).
Run: python3 tools/alta_plot_history.py [first season, default 20222023]
"""
import json
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

OUT = Path(__file__).resolve().parent / '.cache' / 'alta_plot'


def main():
    first = int(sys.argv[1]) if len(sys.argv) > 1 else 20222023
    OUT.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page()
        page.goto('https://www.alta.com/weather', wait_until='load')
        seasons = [s['value'] for s in page.evaluate('window.Alta.weather.snowfall.seasons') if s['value'] >= first]
        for season in sorted(seasons):
            rows = page.evaluate("s => axios.post('/ajax/snowfall-history', { season: s }).then(r => r.data.snowfallHistory)", season)
            (OUT / f'{season}.json').write_text(json.dumps(rows))
            print(season, len(rows), 'days')
            time.sleep(3)
        browser.close()


if __name__ == '__main__':
    main()
