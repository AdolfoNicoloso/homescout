# HomeScout

A personal, visual house finder: answer eight questions, set your cash down and ideal all-in monthly payment, and every US ZIP code is ranked against your money and priorities using real market and government data.

**Live:** https://adolfonicoloso.github.io/homescout/

## Run it

    npm install
    npm run dev        # http://localhost:5199
    npm run data       # rebuild public/data from the sources
    npm test

## Data

Market data is prebuilt into `public/data` and refreshed on the 20th of each month by GitHub Actions. The mortgage rate alone is updated every Thursday (`node scripts/update-rate.mjs`). Flood zones, schools, walkability, nearby places, photos and optional listings are fetched live in the browser.

| Source | Used for |
|---|---|
| [Zillow Research](https://www.zillow.com/research/data/) | Home values, rents, forecasts, neighborhoods. Data provided by Zillow Group |
| Redfin Data Center | Sale prices, days on market, inventory. Non-commercial use, data provided by [Redfin](https://www.redfin.com/news/data-center/) |
| US Census ACS, building permits, TIGERweb | Income, taxes, tenure, commute, boundaries |
| FBI Crime Data Explorer | Violent and property crime |
| FEMA NRI and NFHL | Hazards and flood zones |
| EPA, NCES, County Health Rankings | Walkability, schools, performance |
| FRED (Freddie Mac) | 30-year mortgage rate |
| OpenStreetMap, OpenFreeMap, Esri, Wikipedia | Places, maps, aerials, photos |

Listing feeds need your own key (stored only in your browser), or use the clipper bookmark. Missing data is shown as missing, never estimated. Not financial advice.

## Review a listing

Paste a Zillow, Redfin, Realtor.com, Homes.com or Trulia link on the Review page. The address is read from the link itself (nothing is fetched from the listing site) and located with the US Census geocoder. Price and features come from pasted listing text, the clipper, a RentCast key or typing. The verdict rules are in `src/lib/review.ts`.
