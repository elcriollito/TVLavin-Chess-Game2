# AlphaZero: The Chess AI That Shocked Stockfish and Inspired Leela Chess Zero

**CAISSA Chess Editorial — December 22, 2026**

*How Google DeepMind taught a machine to master chess through self-play, defeated Stockfish 8, and inspired a new generation of neural-network chess engines.*

In December 2017, Google DeepMind presented a startling result: AlphaZero, a system trained through self-play rather than human chess games, had defeated Stockfish 8. The news prompted admiration, scrutiny, and an enduring question: what happened to AlphaZero?

## From AlphaGo to chess

DeepMind's AlphaGo defeated Lee Sedol in 2016. AlphaGo Zero later demonstrated learning through self-play without expert game data. AlphaZero extended the same general approach to chess, shogi and Go. It was taught the game rules, not an opening book or human grandmaster games.

## How did AlphaZero learn?

AlphaZero used reinforcement learning, a deep neural network and Monte Carlo Tree Search. Self-play games generated training examples, and the network learned to predict promising moves and game outcomes. Its search was guided by those learned predictions rather than by a conventional hand-crafted evaluation function.

The famous “four hours” refers to the point at which AlphaZero surpassed the Stockfish benchmark during training, not the complete training duration. The chess training run lasted approximately nine hours and relied on substantial Google TPU infrastructure. This was not a desktop-computer achievement.

## The matches against Stockfish

The initial 2017 report described 100 games against Stockfish 8: 28 wins for AlphaZero, 72 draws and no losses. The expanded 2018 *Science* publication reported a 1,000-game match: 155 AlphaZero wins, 839 draws and six Stockfish wins. That gave AlphaZero 574.5 points out of 1,000.

The result was extraordinary, but the conditions matter. The systems used different hardware and search approaches, and engine enthusiasts raised questions about configuration, openings and the fairness of comparisons. The published results establish AlphaZero's strength in those tests; they do not prove that the original AlphaZero would defeat every modern engine.

## Why its chess looked different

AlphaZero's games attracted attention for sustained initiative, piece activity, king attacks and material sacrifices supported by long-term compensation. These ideas were not unknown to traditional engines or human masters. What astonished observers was that AlphaZero learned such preferences through self-play. Matthew Sadler and Natasha Regan later examined its games in *Game Changer*.

## From AlphaZero to Leela Chess Zero

In 2018, the open-source Leela Chess Zero (Lc0) project began developing a community-trained neural-network chess engine inspired by AlphaZero's published approach. It was not an official Google release or a copy of AlphaZero's private trained network. Volunteers contributed self-play computation, making neural-network chess research accessible beyond a single corporate laboratory.

## Did AlphaZero disappear?

AlphaZero was a research demonstration, not a continuously released commercial chess engine. DeepMind did not publish it as a regularly updated chess product. Its broader research program continued, including MuZero, which explored planning when the environment's dynamics were not supplied in advance.

Meanwhile, chess engines evolved. Lc0 became a major independent competitor, and Stockfish incorporated NNUE neural-network evaluation in 2020. Neural networks and sophisticated search increasingly complemented each other.

## Would AlphaZero beat today's Stockfish?

No verified modern head-to-head test establishes the answer. Comparing the original AlphaZero with 2026 Stockfish or Lc0 would require controlled hardware, time limits and software configurations. Its significance is historical and scientific: it showed how powerful self-play reinforcement learning could become.

AlphaZero did not simply win a match. It helped reshape the questions computer-chess researchers asked.

## Sources
- Google DeepMind, “AlphaZero: Shedding New Light on Chess, Shogi, and Go” (2018): https://deepmind.google/blog/alphazero-shedding-new-light-on-chess-shogi-and-go/
- Silver et al., “A general reinforcement learning algorithm that masters chess, shogi, and Go through self-play,” *Science* (2018): https://doi.org/10.1126/science.aar6404
- Leela Chess Zero official project: https://lczero.org/
- Stockfish official project: https://stockfishchess.org/

## Publication metadata
- SEO title: AlphaZero: How DeepMind Beat Stockfish and Inspired Leela
- Description: Discover how Google DeepMind's AlphaZero defeated Stockfish, inspired Leela Chess Zero, and changed computer chess—and why the famous AI disappeared.
- Slug: alphazero-deepmind-stockfish-leela-chess-zero
- Category: Chess & Artificial Intelligence
- Language: en
- Suggested related route: /analyze
- Featured image: PENDING. Use an original illustration or licensed official DeepMind asset with verified reuse terms; do not substitute unrelated imagery.
- Status: Editorial staging only. Not included in published blog registry or production sitemap.
