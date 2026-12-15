# Phone app checklist (stage 3: look only)

Tick each line on your real phone, then send the ticked list back with a screenshot of each of the four screens
(Home, Ideas, Practice, More). Nothing in this app can place, approve or stop anything yet.

Before you start: the server's two phone services must be switched on, and you must have run
`python -m trading_agent app-device add <a name> --server http://<server tailscale address>:8789` on the server.
The name may use letters, digits, dot, dash and underscore.

1. [ ] Open the app and scan the code (or paste the link). The screen shows the server address and the device name, and asks "Pair this phone?".
2. [ ] After pairing, the phone shows a code like `af59 77fa c67a f50a`. It is the same code `app-device list` shows on the server for this device.
3. [ ] Type the code SHOWN ON THE PHONE on the server: `app-device confirm <name> <code>`. (Until then the list says "NOT confirmed".)
4. [ ] Cold open (close the app fully, open it again): saved figures appear in under a second, then update.
5. [ ] Aeroplane mode: the saved figures stay, with their time and "Cannot reach the server". No spinner that never ends and no blank screen.
6. [ ] Home, Ideas, Practice and More each draw at the phone's normal text size and at the largest text size. Nothing is cut off or overlaps.
7. [ ] TalkBack reads each of the four dock items, the total value and the mode badge.
8. [ ] Rotate the phone once on Home. Nothing breaks.
9. [ ] Leave the app for longer than the "Lock after" time, then reopen it: it asks for the fingerprint or screen lock.
10. [ ] More > Reduce effects on: the panels become solid. Off: the glass comes back. Scrolling is smooth with glass on; if it stutters, say so.
11. [ ] Search: type two letters, see matches; type `buy ITC`: it says "This app cannot do that from a command." and opens nothing. The microphone fills the box with what you say.
12. [ ] On the server run `app-device revoke <name>`. Pull down to refresh: the app says "This phone is no longer paired." with a "Pair again" button, and the saved figures are gone.
13. [ ] There is no Stop, Buy, Sell, Place or Approve button anywhere in the app.
