# Fresh Downloads

An [Aurral](https://github.com/omacom-io/aurral) playlist plugin that keeps a static playlist filled with tracks from your most recently added albums and EPs.

You choose where the music comes from, how recently it was added, which release years are allowed, which genres to keep or skip, how many releases to use, and a hard cap on the total number of tracks.

## Why

Aurral's built-in playlist flows pick from Discover, Library, Trending, New releases, and artists or tags. None of them can answer "give me the tracks from the last N albums I actually downloaded, but only if they were released recently." This plugin does that and keeps the playlist up to date.

## Install

1. In Aurral, open **Settings → Plugins → Install from a link**.
2. Paste this repository's URL:

   ```
   https://github.com/brocass/aurral-fresh-downloads
   ```

3. Turn on **Admin access** (Aurral API) for the plugin — it needs it to read the Library and maintain the playlist.
4. Set the options below and press **Test**. On the first press it creates the playlist immediately and shows what it picked; after that, Test is a side-effect-free preview. Then enable the plugin.

The playlist appears under **Playlists** as soon as it is created. **Refresh Now** is in the playlist's **⋯ menu**. The plugin also refreshes on its schedule.

Aurral has no hook for "the plugin was just enabled", so without pressing Test the first scheduled run can be up to 15 minutes away.

If you change **Playlist name**, the plugin renames the playlist it already manages instead of creating another one.

## Settings

| Setting | What it does |
| --- | --- |
| **Playlist name** | The playlist Aurral keeps up to date. Created if it does not exist. |
| **Albums/EPs to use** | How many of the newest matching releases may feed the playlist. `0` or blank means no limit. |
| **Added in the last (days)** | Only releases added to the Library in the last N days. `0` or blank means any time. |
| **Release year from** | Oldest release year to include. Blank means no lower limit. |
| **Release year to** | Newest release year to include. Blank means no upper limit. |
| **Only these genres** | Comma-separated genres to allow. Blank means all. When set, a release must match one of these, so releases with no genre are skipped. |
| **Genres to skip** | Comma-separated genres you don't want, like `House, Dubstep`. Matches whole words, so `House` also skips Deep House and Tech House, but not Warehouse. Releases with no genre are kept. |
| **Maximum tracks in playlist** | Caps the playlist after the newest matching releases are picked. `0` or blank means no limit. |
| **Include Aurral Library** | Use albums Aurral downloaded and manages. |
| **Include Read-only folders** | Use the folders you added to Aurral as read-only. |
| **Minimum tracks per release** | Skips singles. `2` ignores one-track releases; `4` or more focuses on EPs and albums. |
| **Tracks per release** | `0` takes every available track from each release. |
| **Shuffle track order** | Off keeps album order, newest release first. On shuffles the play order only. |
| **Only refresh on Fridays** | Off refreshes every 24 hours. On refreshes weekly on Friday, in the server's time zone. |

Turn on at least one of **Include Aurral Library** and **Include Read-only folders**. Both off is refused with a clear message.

## How tracks are chosen

- Releases are read from the Library, newest added first, then filtered by the added-date window, release years, minimum track count, and the genres you allow or skip.
- Genre matching uses the genres Aurral has for each release (the same tags behind Aurral's genre pages and filters), ignoring case and punctuation. A term matches a whole word or phrase, so `House` matches House and Deep House but leaves Warehouse alone.
- With **Only these genres** set, a release must match at least one of them, so a release with no genre is skipped. **Genres to skip** then removes anything that matches, even if it also matched the allow list.
- Only tracks that are available in the Library index are used.
- Files that came from an Aurral **Flow** are never used. Flows are temporary, so a cleaned-up flow cannot leave missing tracks in the playlist.
- The track cap is applied deterministically (newest releases first), so a run with no new music produces the same track set. Shuffle only changes the order.
- A signature of the chosen tracks is stored, so the playlist is only rewritten when something actually changed.

## Scheduling

Aurral only supports plugin schedules of `15m`, `1h`, `6h`, and `24h`, so the plugin wakes every 24 hours. With **Only refresh on Fridays** on, it skips every run that is not a Friday.

## Notes

- The playlist is a normal static playlist: playable, editable, and it can be shared or synced like any other.
- "Read-only folders" means all read-only folders you have configured in Aurral, not a single path.
- Genre skipping only sees genres Aurral has indexed for a release. A file with no genre tag is kept rather than guessed at.
- Changing settings does not create a new playlist. Use **Refresh Now** after changing them instead of waiting for the next run.

## License

MIT
