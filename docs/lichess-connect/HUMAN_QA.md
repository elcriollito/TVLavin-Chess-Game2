# CAISSA Lichess Connect S001 — Human QA

Open the stable protected branch alias at [CAISSA Online](https://tv-lavin-chess-game2-git-feature-l-b30100-elcriollitos-projects.vercel.app/online). Authenticate with an authorized Vercel account, then sign in with your own CAISSA QA account. Use the same browser and hostname for Online and the OAuth return. Use a Lichess account you control.

1. Sign in to the preview, open Online, select Lichess, and connect through the official consent screen. Reload and verify persistence.
2. Confirm Bullet/Blitz are unavailable for public matchmaking, while 10+0 and 15+10 work. Confirm Blitz remains available for a direct challenge.
3. Accept the Fair Play notice, find an opponent, and play a casual test game. Confirm moves, promotion, castling, en passant, clocks, draw, and resignation as applicable.
4. Reload mid-game and verify `/api/account/playing` plus the game stream restore the board.
5. In other tabs, try Analyze, Opening Database/Explorer, Mentor Explorer, Endgame Tablebase, and Scanner-to-analysis during the active game. Engine construction and non-engine assistance requests must be denied with `EXTERNAL_ACTIVE_GAME_FAIR_PLAY`; correspondence remains fail-closed too.
6. Finish the game. Verify it leaves active Games, appears once in Game History under Lichess, and does not change any CAISSA rating/tournament statistic.
7. Use Analyze Game and View on Lichess. Confirm Analyze V2 receives the completed PGN and engine analysis is restored.
8. Repeat essential play at 390×844 on iPhone Safari or Android Chrome. Confirm board, clocks, controls, and orientation remain visible.
9. Switch back to CAISSA Chess and run native matchmaking, Daily Games, Lobby, and Tournaments smoke tests.
10. Disconnect. Confirm the upstream token is revoked, status does not persist as connected, and reconnect works.

Record each item as `HUMAN QA VERIFIED` or `FAIL`. Automated mocks cannot replace these checks.

| ID | Evidence to record |
| --- | --- |
| HQA-01 | Start at Connect Account. Sign in and authorize in Lichess, return to CAISSA, then reload and check that the connection persists. Also try cancelling consent. |
| HQA-02 | Find a casual Rapid opponent and confirm that a game starts. |
| HQA-03 | Play a casual human game. Verify colors, moves, clocks and result. |
| HQA-04 | Reload during a game and verify it recovers. Play long enough to cross the default four-minute stream lifetime and confirm play continues without reload. |
| HQA-05 | Confirm the completed game appears once in the Lichess history filter. |
| HQA-06 | Open the completed game in Analyze V2. |
| HQA-07 | Confirm analysis assistance is denied on separate CAISSA tabs during an active external game and restored after it ends. |
| HQA-08 | Repeat connect and play on a phone. |
| HQA-09 | Confirm CAISSA is the default provider and check Online, Lobby, Games and History. |
| HQA-10 | Disconnect, confirm revocation, then reconnect. |
| HQA-11 | If a second human is available, exchange a casual direct challenge between two distinct CAISSA QA and Lichess accounts. |
