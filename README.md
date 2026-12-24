# Jamaica Hurricane Hotline

A phone line anyone in Jamaica can call to ask about emergency shelters, storms near the island and how to prepare for a hurricane, even with no internet. Callers speak naturally, an AI agent answers in real time, and it can text them the details.

Entry for the Twilio Voice AI Hackathon, Track 1 (The Voice AI Agent).

> **A hackathon demonstration, not an official service.** It is not run or endorsed by ODPEM. Shelter names and locations are real, but **whether a shelter is open, how full it is, its coordinator's number and all road closures are simulated**. In danger, call 119 (police) or 110 (fire or ambulance).

## How it works

1. Someone calls the Twilio number, and Twilio asks this server for instructions at `/voice`.
2. The server connects the call to **Twilio Conversation Relay**, Twilio's AI voice service. It turns the caller's speech into text and speaks the replies in an AI voice.
3. Conversation Relay sends the caller's words to `/relay` over a WebSocket. Claude decides what to say, using five tools: `find_shelters`, `get_road_news`, `get_storm_status`, `get_advice` and `text_details`.
4. Replies are streamed back as they are written, and stop if the caller interrupts.
5. `find_shelters` checks a shelter status system for each match: open, full or closed, spaces left, and the coordinator's number. If a shelter is full or closed, it offers one with room. That system is simulated in `src/status.js`; a real one can replace it by returning the same fields.
6. It also estimates the drive to each shelter from the community or landmark the caller names, and routes around closed roads. If a road on the usual way is closed, the agent names it and gives the time for the other way.
7. `get_storm_status` reads the US National Hurricane Center's live feed and works out how far each Atlantic storm is from the caller's parish.
8. Callers on a noisy line can press 1 for shelters, 2 for storm news or 3 to get ready.
9. If the line goes quiet, the hotline asks once whether the caller is there, then says goodbye and hangs up.
10. If the caller agrees, Twilio texts the details to the number they called from.

## Safety choices

- The greeting gives 119 and 110 first. If the AI fails, the caller hears those numbers rather than silence.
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

## Try it by typing

Needs Node.js 20.12 or later and an Anthropic API key. No Twilio account needed.

```
npm install
cp .env.example .env    # add ANTHROPIC_API_KEY
npm run chat
```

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

With `DEMO_EVENT=false` it reports live storms only. Shelters are on standby until a storm comes within 300 miles, and callers are given the coordinator instead. To replay another storm, set `STORM_FEED_URL` to a file from the [NHC archive](https://www.nhc.noaa.gov/archive/activeJson/).

## Travel times and road closures

`src/travel.js` works out the quickest way on OpenStreetMap roads kept in `data/map.json`, so there is no maps account, no fee and no outside service to fail during a storm.

- 588 of the 795 shelters could be placed on the map: 122 at a matching building and 466 at the middle of their community. For the other 207 the agent says it cannot estimate the drive. Where both could be compared (about 100 shelters), the middle of the community was typically within half a mile of the building, and at worst several miles.
- Speeds are averages for each kind of road, set below the limits. They have not been checked against real trips.
- Road closures are simulated, from `data/demo_roads.json`. HERE and TomTom do not list Jamaica in their traffic coverage, and we found no public feed of closures there. To use a real source, pass its incidents to `createTravel` in the same form.
- With `DEMO_EVENT=false` there are no simulated closures.

`scripts/import_map.py` rebuilds the map from the OpenStreetMap exports on the [Humanitarian Data Exchange](https://data.humdata.org/organization/hot).

## Tests

`npm test` runs a full simulated call, including an interruption, with no accounts or network needed.

## Before real use

- Replace the simulated shelter status and coordinator numbers with a live system run by ODPEM or the municipal corporations.
- Replace the simulated road closures with news from the National Works Agency and the police, and have ODPEM supply each shelter's exact position.
- Agree with ODPEM on use of its shelter list and who keeps it current. `scripts/import_shelters.py` loads each new season's spreadsheet.
- The import has 795 shelters, 29 of them listed as alternatives. The spreadsheet's own total is 764, and its parish totals disagree with each other for Portland and St. Elizabeth.
- Have ODPEM review the advice in `data/advice.json`, which is condensed from the [JIS](https://jis.gov.jm/information/tips/hurricane-tips/) and [ODPEM](https://www.odpem.org.jm/family-disaster-preparedness-tips/) websites.
- Test with callers who speak Jamaican Patois.

## License

MIT for the code. `data/map.json` is made from OpenStreetMap data, © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), and is available under the [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/).
