# Cmingle backend v2

Node.js + Express + Socket.IO + MongoDB (Mongoose).

* `/` anonymous random video/text chat (Socket.IO namespace `/chat`, WebRTC signaling)
* `/community.html` accounts + smart community discovery (this document)

## Run
    npm install
    cp .env.example .env     # then export the variables (or set them in your host)
    JWT_SECRET=long-random-string MONGODB_URI=mongodb://127.0.0.1:27017/cmingle npm start
    npm test                 # needs a MongoDB reachable at MONGODB_URI (default 127.0.0.1:27017)

## How discovery works
1. Login/register (or opening a socket) puts the user in the available pool (`Availability` collection).
2. `GET /api/community/discover` returns members with shared interests first (`reason: "similar"`).
3. If nobody matches it returns other active members (`mode: "fallback"`, `reason: "active"`).
4. If nobody new is available: `mode: "none"`, message "No members available right now. Please try again later."
5. Socket events `member:online` / `member:offline` update lists live. Clients just add/remove cards.
6. No duplicates: every suggestion is claimed through a unique MongoDB index (user + suggested), so even parallel requests can't return the same profile twice. A profile can be suggested again after SUGGESTION_WINDOW_MIN (default 30 min).
7. Logout, socket disconnect, ban, account deletion or going stale (login without a socket for STALE_MS) removes the user from the pool.

Gender rule: `GENDER_MATCHING=opposite` (default) shows boys only girls and girls only boys. Use `any` to turn it off.

## API (JWT in `Authorization: Bearer <token>`; Socket.IO: `io({auth:{token}})`)
| Method | Path | Purpose |
|---|---|---|
| POST | /api/auth/register | username, password(8+), gender, interests[], adult:true |
| POST | /api/auth/login | returns token, adds you to the pool |
| POST | /api/auth/logout | invalidates token, disconnects, removes from pool |
| GET | /api/me | your profile |
| PATCH | /api/me/interests, /api/me/privacy | `{discoverable, showInterests, showGender}` |
| DELETE | /api/me | delete account and data |
| GET / POST | /api/availability/me, /api/availability | status `available` or `busy` |
| GET | /api/availability/stats | counts |
| GET | /api/community/discover?limit=10 | smart suggestions |
| POST / DELETE | /api/block/:id | block / unblock |
| GET | /api/blocks | your blocks |
| POST | /api/report/:id | report (also blocks). 3 different reporters = 24h auto-ban |
| GET | /api/mod/reports | moderators only |
| POST | /api/mod/reports/:id/resolve | `{action:"ban"|"dismiss", hours}` |
| POST | /api/mod/unban/:id | moderators only |

Socket events to the client: `ready`, `status:self`, `member:online {member}`, `member:offline {id}`. Client to server: `status:set`.
Moderators: usernames listed in MODERATOR_USERNAMES get the role when they register.

## Security notes
bcrypt password hashes, JWT with server-side revocation (tokenVersion), rate-limited auth, helmet, body size limit, input validation (NoSQL operators are rejected), 18+ confirmation, private fields never returned.

## Before production
HTTPS + TURN server for video, a real secret, MongoDB with auth/backups, email verification and password reset, a proper moderation team and legal pages. Gender is self-declared and unverified. To run several server instances, add the Socket.IO Redis adapter and move the in-memory socket map to Redis.
