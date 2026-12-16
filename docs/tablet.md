# Tablet setup (Galaxy Tab S7 / S8)

1. Factory reset optional; remove unused apps, disable auto-updates of anything but Chrome WebView.
2. Install **Fully Kiosk Browser** (Plus licence is worth it for motion detection and remote admin).
   - Start URL: `https://family.talos.helderheid.be/` (or the LAN IP while testing)
   - Kiosk mode on; *Keep screen on*; *Screen orientation: landscape*
   - *Launch on boot*; *Reload on network reconnect*; *Autoplay audio* on (timer alarm)
   - 🎤 talk to Hermes: *Web Content Settings → Enable Microphone Access* on (and allow the Android
     microphone permission for Fully); *Advanced Web Settings → Enable JavaScript Interface* on (Plus) so
     answers are spoken with Android's Dutch voice (Settings → Text-to-speech → Google, Nederlands (België)).
     Simpler and more reliable: give the dashboard a server voice (`TTS_URL`, see [tts-server](tts-server/README.md)); the tablet then just plays audio. Test it under Ouders → Instellingen → 🔊 Test
   - Optional: *Motion detection* (camera) → screen on when someone walks by
3. Settings → Display → screen timeout max; Battery: keep charging at 85 % (*Protect battery*) — it'll be plugged in 24/7.
4. Mount landscape next to the kitchen; a magnetic wall mount + right-angle USB-C cable keeps it tidy.

The app dims itself 22:00–06:30 and shows the family newspaper (with album photos) after 5 min idle; it reloads itself at 04:00
to pick up new versions.

Viewport: 2560×1600 at DPR 2 → 1280×800 CSS px, which is what the layout is designed for. Any other size works too:
from 820 CSS px wide `web/fit.js` scales the board to the screen (and gives the long side the extra room), so a tablet
that reports another size, a desktop window or a 4:3 screen still shows the whole board without scrolling. Under 820 px
(phones) the board becomes one scrolling column with a bottom dock and full-screen overlays (`@media (max-width: 819px)`
at the end of `web/style.css`).
