# Globe Quest 🌍

A spinning-globe game for learning where every one of the world's **197 countries** is.

**Play:** open `index.html` in a browser. There's nothing to install and no server needed.

## Modes

| Mode | What you do |
|---|---|
| **Explore** | Spin the globe, click any country for its capital, size rank, languages and neighbours. Turn on labels, or the *mastery map* to see which countries you know (green), are learning (yellow) or missed last time (red). |
| **Find it** | You get a country name and flag; click it on the globe. Three tries. A miss tells you what you clicked and how far off you were ("Chad is about 1,200 km northeast of there"). On the second miss you also get the subregion. |
| **Name it** | The globe flies to a highlighted country and you name it. The wrong options are usually its **neighbours**, so you learn whole neighbourhoods. A harder *typing* mode forgives typos and accepts common names (UK, DRC, Ivory Coast…). |

## Learning features

- **Region filter**: study one continent or subregion at a time (Western Africa, the Caribbean, Central Asia…). Everything outside it is dimmed.
- **Smart order** (spaced repetition): countries you missed come back first, then new ones, introduced roughly biggest-first, then ones you already know.
- **Mastery**: a country is *mastered* after three first-try answers in a row; a miss resets it. Progress is saved in your browser (localStorage).
- **Tiny countries** (Vatican, Tuvalu, Caribbean islands…) get a clickable dot until you zoom in far enough to click the real shape.

Controls: drag to spin · scroll or pinch to zoom · `Enter` for next question · `1`–`4` to pick an answer · `Esc` closes the info card.

## What counts as a country

The 193 UN members, the two UN observer states (Vatican City and Palestine), plus Kosovo and Taiwan. Territories such as Greenland and Puerto Rico appear on the globe and in Explore, but they aren't quiz questions.

## Project layout

```
index.html, style.css, app.js   the game (plain JS, no build step)
vendor/                         d3 v7 and topojson-client (vendored so it works offline)
data/countries.js               country facts (generated)
data/world.js                   country shapes (generated from data/countries-50m.json)
tools/build-data.js             regenerates both data files
```

To refresh the data:

```sh
curl -L -o data/countries-50m.json https://cdn.jsdelivr.net/npm/world-atlas@2/countries-50m.json
curl -L -o /tmp/countries.json https://raw.githubusercontent.com/mledoze/countries/master/countries.json
node tools/build-data.js /tmp/countries.json
```

## Credits

- Country shapes: [Natural Earth](https://www.naturalearthdata.com/) (public domain) via [world-atlas](https://github.com/topojson/world-atlas)
- Country facts: [mledoze/countries](https://github.com/mledoze/countries) (ODbL)
- Flags: [flagcdn.com](https://flagcdn.com) (loaded online; falls back to emoji offline)
- Rendering: [d3](https://d3js.org) and [topojson-client](https://github.com/topojson/topojson-client)
