# CAISSA Lichess Connect S001 — Human QA

Use the same browser profile and stable Preview hostname for both products and the OAuth return. Sign in to deployment protection with authorized Vercel access and to CAISSA with an isolated QA identity. Use a Lichess account you control. For direct challenges prepare a second person with a distinct CAISSA QA identity and Lichess account.

- [CAISSA Online Native](https://tv-lavin-chess-game2-git-feature-l-b30100-elcriollitos-projects.vercel.app/online)
- [CAISSA Lichess Connect](https://tv-lavin-chess-game2-git-feature-l-b30100-elcriollitos-projects.vercel.app/lichess)

The owner starts Human QA after accepting the visual separation. Mark each row PASS, FAIL, or SKIP with device, browser, approximate time, and a screen capture if appropriate. Keep consent URLs, tokens, session cookies, and unrelated account details out of evidence.

| ID | Steps and expected result |
| --- | --- |
| HQA-01 | Open Online and Lichess in separate tabs. Online opens its native workspace with Lobby, Daily Games, Tournaments, ratings and Game History. The main navigation and mobile Play hub list Lichess Connect beside FICS. The Lichess route has its own board, New Game, Games and Game History. |
| HQA-02 | Cancel Lichess consent once. Confirm the handler returns to /lichess with a cancellation message. Connect again, approve the official consent screen, and confirm the username and profile link. Reload and verify the link persists. |
| HQA-03 | Accept Fair Play, select casual 10+0, and use Find Opponent. Cancel one live search and verify that it ends. Find an opponent and verify the game appears on the dedicated board. Check the allowed controls, including that 5+0 requires Direct Challenge. |
| HQA-04 | Play a real casual game. Verify player orientation, legal moves, SAN history, clock progression and end state. Exercise promotion, castling, en passant, draw or resignation when the test position permits. |
| HQA-05 | Reload /lichess mid-game, resume from Games, and let a session pass the configured four-minute relay lifetime. Verify recovery from the current position and check that a second tab sees both players’ moves without opening a duplicate upstream stream. |
| HQA-06 | Open native /online while the Lichess game is active. Check that native matchmaking, Lobby, game lists and clocks remain available. Run a native Daily game to completion and verify that it moves to native history. Confirm native rating, standings, Chronicles, podiums and Hall of Fame with existing QA fixtures. |
| HQA-07 | While the Lichess game is active, use direct routes in separate tabs for Analyze V2, Opening Explorer, Mentor Explorer, Tablebase and Scanner. Confirm engine assistance and Scanner handoffs are blocked. Repeat while only a correspondence game remains active. |
| HQA-08 | Finish the Lichess game. It leaves Games and appears once in Lichess Game History with opponent, result, date, control and rated/casual status. Check PGN download and View on Lichess. Open Analyze Game and confirm Analyze V2 imports the PGN and restores engine analysis after all active Lichess games finish. Compare native history and rating with HQA-06. |
| HQA-09 | Post a correspondence seek and verify the returned acknowledgement and eventual placement under Active Correspondence Games. Check side to move and resume on the Lichess board. Correspondence seeks are managed with Lichess after posting. |
| HQA-10 | On iPhone Safari and Android Chrome, verify a square board, clocks, status, essential actions, moves and secondary panels in that order. Check portrait, landscape, and normal scrolling without horizontal overflow. Repeat a connection and game resume on mobile. |
| HQA-11 | Disconnect and confirm the linked status disappears. Verify the grant is revoked in Lichess OAuth settings, then reconnect. Finish any active Lichess games before disconnecting to leave Fair Play in a confirmed terminal state. |
| HQA-12 | With a second QA player, exchange a casual direct challenge. Verify incoming and outgoing rows, accept, decline and cancel, and resume the accepted game. |
| HQA-13 | Open FICS and check its existing lobby and board. Run the Scanner smoke and confirm Scanner-to-Analyze works after the Fair Play gate clears. |

An automated upstream fixture can exercise the UI and state transitions. Consent, real matchmaking, play under real clocks, reconnection on an uninterrupted human game, and the delivery of external challenges require Human QA.
