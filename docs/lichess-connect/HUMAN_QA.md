# CAISSA Lichess Connect S001 — Human QA

Prerequisites: protected authoritative-project preview, isolated Clerk and Supabase, preview-only feature flag and encryption secret, and a real test Lichess account controlled by the owner.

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
