# TVNova HTTP stream relay

TVNova on GitHub Pages can use this Node service to play HTTP HLS channels. It streams the original media and rewrites references in HLS manifests while serving them. Original channel URLs remain the identifiers for favorites and playlist entries. The relay also supports fetching an HTTP channel list for import. DASH manifest rewriting and transcoding are outside its scope.

## Free deployment for personal viewing

1. Open [Deploy on Render](https://render.com/deploy?repo=https://github.com/Kolomiiets-Yosyp/tvnova-browser), sign in and review the Free web service.
2. Enter the origins of your stream providers in `STREAM_ORIGINS`. Use the scheme, host and port, separated by commas. For an address such as `http://media.example:8015/play/channel/index.m3u8`, enter `http://media.example:8015`. Include the origin of an HTTP channel list if importing it by URL. Include CDN and redirect origins used by those providers. Only enable upstreams you trust to serve media.
3. Deploy. Copy the service HTTPS address and the generated `RELAY_KEY` from the service's Environment settings. Keep the key private.
4. Open [TVNova](https://kolomiiets-yosyp.github.io/tvnova-browser/) on the TV. Under **Settings → HTTP stream relay**, enter the address and key, then select **Save relay**. Open an HTTP HLS channel from your existing list. Clear both fields and save to disconnect.

Free instances sleep when idle and have limited bandwidth. Review [Render's free service limits](https://render.com/docs/free) before watching. A workspace without a payment method is suspended if it exhausts its monthly included outbound bandwidth. Playback requires the provider to accept connections from the relay and the TV to support the stream's codec and HLS playback.

For another Node host, run `node relay/server.mjs` on Node 22 or later behind HTTPS. Set `STREAM_ORIGINS` and a private random `RELAY_KEY` of at least 24 characters. `PORT` defaults to 8080. `PLAYER_ORIGIN` defaults to the TVNova GitHub Pages origin.
