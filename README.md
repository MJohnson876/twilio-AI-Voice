# Jamaica Disaster Hotline

A phone line anyone in Jamaica can call to ask about emergency shelters, storms and earthquakes near the island and how to stay safe in any natural disaster, and to say what they need, even with no internet. Needs appear on a live board for coordinators. Callers speak naturally, an AI agent answers in real time, and it can text them the details.

Entry for the Twilio Voice AI Hackathon, Track 1 (The Voice AI Agent).

> **A hackathon demonstration, not an official service.** It is not run or endorsed by ODPEM. Shelter names and locations are real, but **whether a shelter is open, how full it is, its coordinator's number, all road closures, and which hospitals and water points are working are simulated**. **Nobody is sent to anyone who reports a need**, and callers are told so. In danger, call 119 (police) or 110 (fire or ambulance).

## How it works

1. Someone calls the Twilio number, and Twilio asks this server for instructions at `/voice`.
2. The server connects the call to **Twilio Conversation Relay**, Twilio's AI voice service. It turns the caller's speech into text and speaks the replies in an AI voice.
3. Conversation Relay sends the caller's words to `/relay` over a WebSocket. Claude decides what to say, using eleven tools: `find_shelters`, `find_high_ground`, `get_road_news`, `get_damage_report`, `get_storm_status`, `get_earthquake_news`, `get_advice`, `get_help_points`, `report_need`, `check_request` and `text_details`.
4. Replies are streamed back as they are written, and stop if the caller interrupts.
5. `find_shelters` checks a shelter status system for each match: open, full or closed, spaces left, and the coordinator's number. If a shelter is full or closed, it offers one with room. That system is simulated in `src/status.js`; a real one can replace it by returning the same fields.
6. It also estimates the drive to each shelter from the community or landmark the caller names, and routes around closed roads. If a road on the usual way is closed, the agent names it and gives the time for the other way.
7. `get_storm_status` reads the US National Hurricane Center's live feed and works out how far each Atlantic storm is from the caller's parish.
8. Speech recognition starts with Jamaica's parishes and main towns, and once the caller's parish is known it listens for that parish's communities too. A place that only sounds like one we know is checked with the caller.
9. Callers on a noisy line can press 1 for shelters, 2 for storm and earthquake news, 3 for safety advice or 4 to report a need.
10. If the line goes quiet, the hotline asks once whether the caller is there, repeating any question that is still open, then says goodbye and hangs up.
11. Coordinators and first responders can ask which areas are worst hit, or how badly one place was damaged, and get a link to the [damage map](#the-damage-map) by text.
12. If the caller agrees, Twilio texts the details to the number they called from.

## Safety choices

- The greeting gives 119 and 110 before it asks anything. If the AI fails, the caller hears those numbers rather than silence.
- Shelter texts are built from the data file, not written by the AI, so an address cannot be misquoted.
- Shelters come from ODPEM's [National Emergency Shelter Listing 2026-2027](https://www.odpem.gov.jm/shelters/). The list does not say which are open, so status comes from the simulated system, and the greeting, the agent and the texts all say so.
- Simulated coordinator numbers use 555-0100 to 555-0199, which are reserved for fiction, so they cannot reach a real person.
- If the caller's community is not on the list, the agent only offers shelters within an estimated 30-minute drive. If it cannot place the community on the map, it asks for the nearest town.
- Drive times are estimates without traffic, and never a promise that a route is safe. The server words the drive time, closed roads and radio reminder itself, because in tests the AI sometimes left a closure out or changed its meaning.
- If there is no source of road news, the agent says it cannot check for closures.
- Storm facts come only from the feed. The agent is told never to predict a storm's path, and if the feed is down it says it cannot check, not that there is no storm.
- Any storm feed other than the live one is announced as a drill.
- Calls end after ten minutes, because the number is public.
- Requests that are not signed by Twilio are refused.
- At most three texts per call, only to the caller's own number, and only after their own words ask for one or accept the offer.

## Beyond hurricanes

The hotline covers hurricanes, floods, earthquakes, tsunamis, landslides, fires and droughts. Advice that is right for one can be wrong for another, so each has its own, condensed from ODPEM's [disaster booklet](https://www.odpem.gov.jm/wp-content/uploads/2019/08/Natural-Disaster-Booklet-wecompress.com_.pdf) and website.

- If a caller says that the ground is shaking or the sea is pulling back, the server gives the advice at once, without waiting for the AI. It does the same if a building is on fire, or a caller asks to cross flood water.
- All advice is said word for word by the server. In tests the AI sometimes lost it, or added its own.
- `get_earthquake_news` reads the [US Geological Survey](https://earthquake.usgs.gov/fdsnws/event/1/) feed for the last three days. It is always live, never part of the drill.
- **There is no feed of tsunami, flood or landslide warnings.** The agent says that it cannot check them, and sends callers to the radio, ODPEM or the Meteorological Service. Every earthquake answer tells people near the sea to go to high ground if they felt strong shaking.
- ODPEM's shelter list is for the hurricane season and does not say how high a shelter is. So while a tsunami is possible the agent only names shelters that our own height check found to be high enough, and after an earthquake it says that it cannot tell whether the building was checked.

## High ground in a tsunami

A caller who reports a tsunami first hears "go to high ground now, on foot if you can". The server then says which way to go from their community, how far the nearest high ground is, and, if they ask, the nearest open shelter on high ground. None of this waits for the AI, and `src/heights.js` looks nothing up online.

- Heights come from the free [Copernicus 30 metre height model](https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM). `scripts/import_heights.py` combines them with OpenStreetMap roads into `data/heights.json`.
- ODPEM's booklet says to go 100 feet (30 metres) up, or 2 miles (3 kilometres) inland. We ask for 45 metres, or 4 kilometres inland on ground above 10 metres, because the model can count trees and roofs as ground.
- A place counts as high only if the lowest ground around it does. Around a shelter that is only placed by its community, that means half a mile, and every community in its entry must be high too. 376 shelters pass.
- A way is only given if it leads away from the sea and does not follow the shore. Where there is none within 5 miles, the caller hears just the direction.
- A road is only named if no part of it is nearer the sea than where the caller starts.
- **These are estimates, not official evacuation routes**, and callers are told so. We found no published evacuation map for the whole island. The check does not know about bridges, rivers or fallen buildings.

## Direct lines for police and fire stations

119 and 110 always come first. If the caller has said where they are, the server then adds the direct lines of a police and a fire station in that parish, once in a call, and again if they cannot get through or ask. Texts have them too.

- **These are real numbers, so please do not call them to test.** The made-up numbers in this project all contain 555.
- A phone call does not show where it comes from, so the station is chosen from the parish and community the caller names. It is the closest one on our list in that parish, or the parish's main one.
- `data/stations.json` has 19 police and 28 fire numbers, each with the pages it was read from on December 24, 2026. Police numbers come from notices by the Jamaica Constabulary Force or the Jamaica Information Service, a United Nations sheet and news reports, and fire numbers from the Jamaica Fire Brigade and two directories. Numbers that the sources disagree on were left out.
- **There is no direct police line for Westmoreland**, because the notices from there give different numbers. Callers there get the fire station only.
- None of the numbers was called to check it. Have the police and the fire brigade confirm the list before real use.
- The server says the numbers, never the AI, and any other station number the AI writes is dropped. While a tsunami is possible, callers only hear them if they ask, because they must move first.

## Reporting a need, and the coordinator board

A caller can say what their household needs, such as water, medicine, power for medical equipment or a ride to a shelter. The agent asks where they are, how many people there are, and whether anyone is hurt or vulnerable. The request then appears on `/board/`, beside a map, where a team can take it, mark it done or put it back.

- **The server adds a request only after it has read the details back and heard a clear yes.** The AI cannot add one. If it says that it has when it has not, that sentence is removed before it is spoken.
- Once someone is hurt, every reply gives 119 and 110, and sentences hinting that help is coming are removed.
- Callers are told before and after that this is practice, that nobody will be sent, and to call 119 or 110 for real help.
- Fixed rules set the order, not the AI. Urgent: someone is hurt, or needs rescue, medical care or power for medical equipment. High: medicine, or someone vulnerable needs water, food or a ride. The longest waiting comes first in each group.
- Once a team takes a request, no other team can take it.
- The caller can ring back from the same phone and ask what happened to it.
- No names are asked for. Pins mark the middle of a community, not a home, and the board shows only the last four digits of a phone number.
- Requests are kept in memory only. They are deleted after a day, or when the server restarts. A caller can have three open at a time.
- The board opens with an access code, and starts with made-up requests from `data/demo_requests.json`, which reset every six hours.

`get_help_points` says which hospitals are working and where water is given out. The hospitals' names are real; the rest is simulated, in `data/demo_help_points.json`. How to make water safe and avoid illness after a flood comes from the Ministry of Health and Wellness, the Jamaica Information Service and the Western Regional Health Authority, linked in `data/advice.json`. The server says those amounts itself, so the AI cannot misquote one.

## The damage map

`/damage/` shows western Jamaica before and after Hurricane Melissa, to help coordinators and first responders see where to go first. It opens on Black River, one of the worst-hit towns, with the before and after pictures side by side; moving one moves the other. Pick another community from the ranked list, switch to one picture with a slider, mark the badly damaged buildings in red on the after picture, or open an aerial close-up of the worst-hit spot. To see it on your own computer, run `npm install` and `npm run map`; it shows the board too, and needs no accounts or keys.

- **The pictures and damage figures are real**, from October and November 2025. They are not part of the simulated drill, and say nothing about a newer storm.
- The ranking counts buildings that Microsoft's AI for Good Lab judged from the air. "Badly damaged" is our cut-off: at least half of the building's outline looks damaged. It is an estimate, not an inspection.
- 150,304 buildings were checked, and cloud hid 81,125 more. Only parts of Westmoreland, St. Elizabeth and St. James were covered, so the page and the agent never call an unseen place undamaged.
- Damage sentences are worded by the server from the records, so the AI cannot misquote a figure.
- The before-and-after pictures show about 10 metres of ground per dot, enough to see hillsides stripped of leaves but not single roofs. The close-ups are far sharper, but only show the time after the storm, because we found no equally sharp earlier picture that is free to reuse.
- The page loads no maps service, so it keeps working if one is down.

For another storm, change the settings at the top of `scripts/import_damage.py` and `scripts/import_pictures.py` and run them. It depends on someone publishing a damage assessment: the pictures used here were taken 1 to 5 days after landfall.

## Try it by typing

Needs Node.js 20.12 or later and an Anthropic API key. No Twilio account needed.

```
npm install
cp .env.example .env    # add ANTHROPIC_API_KEY
npm run chat
```

While it runs, http://localhost:3000/board/ shows the requests you make, and http://localhost:3000/try/ is the same conversation in a browser. These pages answer only to your own computer, so they need no code.

## Put it online

The server needs one always-running process, because it holds a WebSocket open for each call and keeps the requests in memory. Services that run each web request separately, such as Vercel, do not suit it. On Render, a web service built from the `Dockerfile` works without changes; set its health check to `/health`.

It starts without any settings, and turns each part on as you fill them in:

| Setting | Turns on |
| --- | --- |
| none | the start page and the damage map |
| `ACCESS_CODE` | the coordinator board |
| `ANTHROPIC_API_KEY` as well | trying the hotline by typing, at `/try/` |
| the Twilio settings as well | the phone line |

The typing page answers at most 300 messages a day, to protect the Claude credit.

## Run it on a phone line

Conversation Relay needs an upgraded Twilio account; it is not available on trials.

1. In the Twilio Console, open Communications > Voice > Settings > Privacy & Security and accept the predictive and generative AI/ML addendum.
2. Buy a number that supports voice and SMS.
3. Fill in every setting in `.env`. `PUBLIC_HOST` is this server's public hostname and must support HTTPS and WebSockets.
4. Run `npm start`.
5. Set the number's voice webhook to `https://PUBLIC_HOST/voice` (HTTP POST).

The server can run on any host that keeps it awake and supports WebSockets. The `Dockerfile` builds it, `/health` reports that it is up, and the log shows how long each reply took to start.

## The demo drill

There may be no storm when you want to show the hotline working, and shelters open for an event, not all year. So with `DEMO_EVENT=true` (the default) the hotline runs a drill: it replays [Hurricane Melissa on October 27, 2025](https://www.nhc.noaa.gov/archive/activeJson/2025/CurrentStorms_2025-10-27-2356.json), with shelters open and filling up. It still checks the live feed and tells callers whether there is a real storm.

With `DEMO_EVENT=false` it reports live storms only. Shelters are on standby until a storm comes within 300 miles. After an earthquake of magnitude 5.5 or more within 100 miles, the agent says it cannot tell which are open. In both cases callers are given the coordinator instead. To replay another storm, set `STORM_FEED_URL` to a file from the [NHC archive](https://www.nhc.noaa.gov/archive/activeJson/).

## Travel times and road closures

`src/travel.js` works out the quickest way on OpenStreetMap roads kept in `data/map.json`, so there is no maps account, no fee and no outside service to fail during a storm.

- 580 of the 795 shelters could be placed on the map: 126 at a matching building and 454 at the middle of their community. For the other 215 the agent says it cannot estimate the drive. Where both could be compared (about 100 shelters), the middle of the community was typically within half a mile of the building, and at worst several miles.
- Speeds are averages for each kind of road, set below the limits. They have not been checked against real trips.
- Road closures are simulated, from `data/demo_roads.json`. HERE and TomTom do not list Jamaica in their traffic coverage, and we found no public feed of closures there. To use a real source, pass its incidents to `createTravel` in the same form.
- With `DEMO_EVENT=false` there are no simulated closures.

`scripts/import_map.py` rebuilds the map from the OpenStreetMap exports on the [Humanitarian Data Exchange](https://data.humdata.org/organization/hot).

## Tests

`npm test` runs a full simulated call, including an interruption, with no accounts or network needed.

## Before real use

- Replace the simulated shelter status and coordinator numbers with a live system run by ODPEM or the municipal corporations.
- Replace the practice board with the coordinators' own system: named accounts, a record of who did what, a database, and rules for keeping health details. Then callers can be told that someone will see their request.
- Replace `data/demo_help_points.json` with reports from the Ministry of Health and Wellness and the National Water Commission.
- Replace the simulated road closures with news from the National Works Agency and the police, and have ODPEM supply each shelter's exact position.
- Agree with ODPEM on use of its shelter list and who keeps it current. `scripts/import_shelters.py` loads each new season's spreadsheet.
- The import has 795 shelters, 29 of them listed as alternatives. The spreadsheet's own total is 764, and its parish totals disagree with each other for Portland and St. Elizabeth.
- Have ODPEM and the Ministry of Health and Wellness review the advice in `data/advice.json` and `src/hazards.js`, which is condensed from the sources listed there, including the [JIS](https://jis.gov.jm/information/tips/hurricane-tips/) and [ODPEM](https://www.odpem.org.jm/family-disaster-preparedness-tips/) websites.
- Connect tsunami warnings, which the Pacific Tsunami Warning Center sends to national agencies, and the Meteorological Service's flood warnings. Use the Earthquake Unit at UWI, which records more local earthquakes than the US feed.
- Test with callers who speak Jamaican Patois.

## License

MIT for the code. The damage map uses open data under its own terms: building damage from [Microsoft AI for Good Lab](https://data.humdata.org/dataset/hurricane-melissa-building-damage-assessment-in-jamaica) (CC BY 4.0), regrouped here by community; modified Copernicus Sentinel data 2025 in `web/tiles`; and cropped [NOAA emergency response imagery](https://registry.opendata.aws/noaa-eri/) in `web/closeups`, which NOAA does not endorse. [Leaflet](https://leafletjs.com) is BSD-2-Clause. Parish outlines in `site/island.json` are simplified from the [Social Development Commission's boundaries](https://data.humdata.org/dataset/cod-ab-jam) (CC BY-IGO). The roads in that file, `data/map.json` and the place names in `data/damage.json` are made from OpenStreetMap data, © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), and are available under the [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/). `data/heights.json` was produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved. The organisations in charge of the Copernicus programme by law or by delegation do not incur any liability for any use of the Copernicus WorldDEM-30.
