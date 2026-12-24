# Jamaica Hurricane Hotline

A phone line anyone in Jamaica can call to ask about emergency shelters, storms near the island and how to prepare for a hurricane, even with no internet. Callers speak naturally, an AI agent answers in real time, and it can text them the details.

Entry for the Twilio Voice AI Hackathon, Track 1 (The Voice AI Agent).

> **Not for real emergencies.** The shelters in this repository are invented sample data. In danger, call 119 (police) or 110 (fire or ambulance).

## How it works

1. Someone calls the Twilio number, and Twilio asks this server for instructions at `/voice`.
2. The server connects the call to **Twilio Conversation Relay**, Twilio's AI voice service. It turns the caller's speech into text and speaks the replies in an AI voice.
3. Conversation Relay sends the caller's words to `/relay` over a WebSocket. Claude decides what to say, using four tools: `find_shelters`, `get_storm_status`, `get_advice` and `text_details`.
4. Replies are streamed back as they are written, and stop if the caller interrupts.
5. `get_storm_status` reads the US National Hurricane Center's live feed and works out how far each Atlantic storm is from the caller's parish.
6. Callers on a noisy line can press 1 for shelters, 2 for storm news or 3 to get ready.
7. If the line goes quiet, the hotline asks once whether the caller is there, then says goodbye and hangs up.
8. If the caller agrees, Twilio texts the details to the number they called from.

## Safety choices

- The greeting gives 119 and 110 first. If the AI fails, the caller hears those numbers rather than silence.
- Shelter texts are built from the data file, not written by the AI, so an address cannot be misquoted.
- While `data/shelters.json` is marked `"sample": true`, shelter texts say TEST ONLY and the agent is told to say so on the call.
- Storm facts come only from the feed. The agent is told never to predict a storm's path, and if the feed is down it says it cannot check, not that there is no storm.
- Any storm feed other than the live one is announced as a drill.
- Calls end after ten minutes, because the number is public.
- Requests that are not signed by Twilio are refused.
- At most three texts per call, only to the caller's own number.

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

## Run a drill

There may be no storm when you want to show the hotline working. Set `STORM_FEED_URL` to a file from the [NHC archive](https://www.nhc.noaa.gov/archive/activeJson/), such as [Hurricane Melissa on October 27, 2025](https://www.nhc.noaa.gov/archive/activeJson/2025/CurrentStorms_2025-10-27-2356.json). Clear it afterwards to go back to live storms.

## Tests

`npm test` runs a full simulated call, including an interruption, with no accounts or network needed.

## Before real use

- Replace `data/shelters.json` with the official ODPEM list, and agree who keeps it current.
- Have ODPEM review the advice in `data/advice.json`, which is condensed from the [JIS](https://jis.gov.jm/information/tips/hurricane-tips/) and [ODPEM](https://www.odpem.org.jm/family-disaster-preparedness-tips/) websites.
- Test with callers who speak Jamaican Patois.

## License

MIT
