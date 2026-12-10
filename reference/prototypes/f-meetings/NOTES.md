# F · Meetings

![Meeting series with open to-dos](01-series.webp)

**Idea.** Meeting notes (P7) as series, not loose notes. A strip shows six weeks: one lane per series, a dot per meeting, a dashed `+` for the next one. A to-do that is still open draws a dashed thread from the meeting it came from to today. Opening a meeting shows three columns: Said, Decided, To do.

**Good.** Open to-dos travel with the series. Week 43 lists "Send Quarry names to legal" as "from week 42 · open 14 days". Ticking it anywhere ends its thread. Start today's sync (`n`) creates week 44 with what is still open and last time's decisions to check. Decisions from every meeting form one log (`d`). Empty series and a Barkpark error each have their own state, and Try again recovers.

**Trade-off.** Meeting dates and series are invented in `meetings.mjs`; fixture notes have none. "Decided" is guessed from wording such as "approved" and "signed off". Nothing is saved: a finished draft lives until reload.

**With more time.** Attendees, a reminder before the next meeting, drag a to-do into a project board (D), link a decision to the note it changes.

States: 1 series · 2 meeting · 3 start today · 4 decisions · 5 empty series · 6 Barkpark down. Keys: `←` `→` meetings, `n` start next, `d` decisions, `Esc` back.

Run: `node build.mjs`, open `index.html` (`?theme=dark`, `#s=1`–`6`).
