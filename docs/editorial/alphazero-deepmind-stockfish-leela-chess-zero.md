# AlphaZero: The Chess AI That Shocked Stockfish and Inspired Leela Chess Zero

**CAISSA Chess Editorial — December 22, 2026**

AlphaZero stunned chess in 2017, then faded from public competition. Discover how it learned, defeated Stockfish 8, and inspired Leela Chess Zero.

In December 2017, the chess world witnessed something extraordinary. For decades, computer chess had followed a relatively familiar path: faster processors, deeper searches, stronger evaluation functions, and increasingly sophisticated algorithms. Then Google DeepMind introduced AlphaZero.

Unlike conventional chess engines, AlphaZero had not been trained on the collected wisdom of grandmasters. It was given the rules of chess and learned by playing against itself.

Within hours, it had developed a level of chess understanding capable of challenging Stockfish, one of the strongest engines ever created.

What followed was not simply another victory in computer chess. It was a demonstration of a fundamentally different way for machines to learn.

## From AlphaGo to AlphaZero: The Birth of a New Chess Intelligence

The story begins before AlphaZero ever played a chess game. In 2016, Google DeepMind's AlphaGo defeated legendary Go player Lee Sedol, demonstrating the power of deep neural networks combined with advanced search techniques.

Its successor, AlphaGo Zero, took the idea further by learning Go through self-play rather than relying on expert human games.

AlphaZero extended this approach to three different games: chess, shogi, and Go.

The research team included David Silver, Thomas Hubert, Julian Schrittwieser, Demis Hassabis, and other scientists at DeepMind.

The central ambition was remarkable: could a single learning algorithm master several complex games without being explicitly taught how experts played them? AlphaZero provided compelling evidence that it could.

## How Did AlphaZero Learn Chess in Just Four Hours?

### Four-hour benchmark, nine-hour training run

The famous four-hour achievement is real, but it requires an important explanation.

AlphaZero did not complete all its chess training in four hours. According to DeepMind's expanded 2018 research, it first surpassed the tested Stockfish benchmark after approximately four hours, while its full chess training lasted about nine hours. Nor was this achieved on an ordinary desktop computer.

The training process relied on Google's specialized Tensor Processing Units, or TPUs, running large-scale computations. AlphaZero learned through a process called reinforcement learning.

At the beginning, its moves were effectively random. It played games against itself, evaluated their outcomes, and gradually adjusted the parameters of its neural network. Over millions of games, patterns emerged.

The system learned which positions were promising, which moves increased its chances of success, and how apparently unfavorable decisions could produce long-term advantages. Its neural network guided a search process known as Monte Carlo Tree Search.

Instead of examining every possible continuation as deeply as possible, AlphaZero concentrated its computational effort on variations its learned model considered promising.

DeepMind reported that AlphaZero searched approximately 60,000 chess positions per second, compared with roughly 60 million for Stockfish in its published comparison.

This did not mean that AlphaZero used less total computing power. The two systems ran on substantially different hardware.

It meant that AlphaZero approached the problem of chess search in a radically different way.

## The Historic Battle: AlphaZero vs. Stockfish

When DeepMind announced its initial results in December 2017, the chess community was astonished.

AlphaZero had faced Stockfish 8, the engine associated with the 2016 Top Chess Engine Championship title.

The initial 100-game experiment produced an extraordinary result: 28 victories for AlphaZero, 72 draws, and no defeats.

The research attracted enormous attention, but it also generated legitimate questions about hardware, opening preparation, time controls, and the configuration of Stockfish.

In December 2018, DeepMind published a substantially expanded evaluation in the journal Science. This time, the researchers reported a 1,000-game match.

## The Results That Made Chess History

### The published 2018 match

AlphaZero won 155 games, drew 839 and lost six to Stockfish 8, for a total of 1,000 games. AlphaZero scored 574.5 points out of a possible 1,000.

That represented a decisive victory under the published experimental conditions.

In the expanded evaluation, the engines operated under a time control of three hours per game plus 15 seconds per move. Stockfish ran on 44 CPU cores, while AlphaZero used four first-generation TPUs with a 44-core host. The research also included other test configurations.

DeepMind also tested AlphaZero against Stockfish using selected opening positions and additional configurations, reporting favorable results across those experiments.

Nevertheless, these were controlled research matches, not an unrestricted championship between every available engine and hardware configuration. The distinction matters.

AlphaZero demonstrated extraordinary strength. It did not establish that every neural-network engine would defeat every future version of Stockfish.

## A Machine That Played Chess Like an Artist?

Perhaps the most fascinating aspect of AlphaZero was not the match score. It was the character of its play.

Traditional engines were already capable of spectacular sacrifices and extraordinary tactical calculations. But AlphaZero drew attention for its persistent emphasis on piece activity, long-term initiative, king attacks, and positional compensation.

It was willing to surrender material when its neural network and search indicated that activity or pressure could justify the investment.

Grandmaster Matthew Sadler and Woman International Master Natasha Regan studied AlphaZero's games extensively, later publishing their findings in Game Changer.

Their work helped explain why AlphaZero's decisions appeared so unusual even to experienced chess players.

AlphaZero had independently rediscovered familiar principles of chess strategy while developing preferences that sometimes challenged conventional expectations.

Its play reminded the chess community that a position cannot always be understood simply by counting material or examining immediate tactical threats. And yet AlphaZero was not thinking like a human being.

Its decisions emerged from mathematical optimization, neural-network evaluation, and search.

The beauty chess players perceived in those decisions was a human interpretation of a machine's remarkable performance.

## The Birth of Leela Chess Zero

AlphaZero was never released as an ordinary downloadable chess engine. That limitation inspired a new project.

In early 2018, programmers and computer-chess enthusiasts began developing Leela Chess Zero, commonly known as Lc0.

The project drew inspiration from AlphaZero's published methods and the open-source Leela Zero ecosystem.

One of its early driving forces was Gary Linscott, a developer associated with Stockfish.

Unlike DeepMind's proprietary research system, Leela Chess Zero embraced community participation.

Volunteers could contribute computing resources to generate self-play games and help train neural networks.

What had required Google's specialized infrastructure became a collaborative experiment involving chess enthusiasts around the world.

Leela Chess Zero was not a released copy of AlphaZero, nor did it inherit AlphaZero's original trained neural network. It was an independent implementation of similar fundamental ideas.

As its software, training methods, and neural networks improved, Lc0 developed into a formidable competitive engine in its own right. AlphaZero had inspired a movement. Leela Chess Zero helped bring that movement to the public.

## What Happened to AlphaZero? Why Did It Disappear?

This is perhaps the most misunderstood part of the story. AlphaZero did not vanish because its chess ideas failed.

It was primarily a research system, developed to investigate general-purpose reinforcement learning rather than to become a commercial chess engine.

After its major publications in 2017 and 2018, DeepMind did not turn AlphaZero into a publicly maintained engine competing continuously in computer-chess championships.

Instead, the research organization continued exploring more general learning systems.

One important successor was MuZero, first described in a 2019 preprint and published in Nature in 2020.

MuZero extended the underlying ideas by learning to plan without being supplied with the complete rules or dynamics of the environment in advance. Meanwhile, the chess world was changing.

Leela Chess Zero continued developing neural-network chess, while Stockfish itself underwent a major architectural evolution.

In 2020, Stockfish introduced NNUE-based evaluation, combining neural-network evaluation with its powerful traditional search framework.

The apparent opposition between conventional search and neural-network intelligence had begun to dissolve.

Today, the influence of neural networks is deeply embedded in elite computer chess.

AlphaZero's public chess experiment belonged to a particular moment in AI history. Its ideas did not disappear with it.

## AlphaZero vs. Modern Chess Engines: Would It Still Win Today?

A natural question remains. Could the original AlphaZero defeat the strongest versions of Stockfish or Leela Chess Zero available in 2026?

There is no publicly documented direct head-to-head match between the original research system and the strongest 2026 versions under comparable conditions.

Comparing the original research system with modern engines would require carefully controlled hardware, software, time controls, and testing conditions.

Since 2018, both Stockfish and Leela Chess Zero have benefited from years of development.

It would therefore be misleading to describe the original AlphaZero as the strongest chess engine today.

Its historical importance rests on something more enduring than a contemporary rating. It changed the direction of computer-chess research.

## The Legacy of AlphaZero

Before AlphaZero, the dominant public image of computer chess was a machine searching enormous numbers of possibilities.

After AlphaZero, the chess world had a powerful demonstration that a machine could develop extraordinary playing strength by learning from its own experience.

The distinction was not absolute: traditional engines had long incorporated sophisticated evaluation and learning techniques, and neural-network systems still depended on search. But AlphaZero shifted the balance.

It demonstrated that learned evaluation and selective search could compete successfully with one of the strongest established approaches.

Its influence helped inspire Leela Chess Zero and contributed to a broader transformation in computer chess. For players, the legacy is practical as well as historical.

We can now study chess positions through multiple computational perspectives, examine long-term sacrifices with increasingly sophisticated tools, and revisit strategic assumptions that once seemed unquestionable. AlphaZero was never just about defeating Stockfish.

It was about discovering how much a machine could learn when it was allowed to explore the game for itself.

And in doing so, it opened another chapter in the centuries-old relationship between chess and human intelligence.

To explore these ideas yourself, compare candidate moves in [CAISSA Analyze](/analyze) or examine how openings develop in the [CAISSA Opening Database](/opening-database). The tools are separate from AlphaZero itself; they let you study the strategies that made its games memorable.

## Sources and Further Reading

Google DeepMind: [AlphaZero: Shedding New Light on Chess, Shogi, and Go](https://deepmind.google/blog/alphazero-shedding-new-light-on-chess-shogi-and-go/) (December 2018), including the match results and hardware conditions.

David Silver and colleagues: [2017 preprint](https://arxiv.org/abs/1712.01815) and [A General Reinforcement Learning Algorithm That Masters Chess, Shogi, and Go Through Self-Play](https://doi.org/10.1126/science.aar6404), Science, 2018.

The open-source [Leela Chess Zero project](https://lczero.org/dev/wiki/what-is-lc0/) and its [2018 account of community contributions](https://lczero.org/blog/2018/10/contributing-to-leela-chess-zero/).

Stockfish: [Introducing NNUE Evaluation](https://stockfishchess.org/blog/2020/introducing-nnue-evaluation/) and [Stockfish 12](https://stockfishchess.org/blog/2020/stockfish-12/) (2020).

Google DeepMind: [AlphaZero and MuZero](https://deepmind.google/research/alphazero-and-muzero/), explaining the research direction beyond computer chess.
