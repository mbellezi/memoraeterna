# Ideias emergentes: proposta inicial

· 2026-12-08 · Marcos

Uma função que parte de uma semente sua (um tema, uma área de pesquisa ou uma pergunta), percorre as notas, as relações e o grafo da biblioteca e devolve propostas de ideias que não estão escritas em nenhuma nota, sempre mostrando de onde cada uma saiu e o que veio de fora da biblioteca. É um esboço para depois da F7 e continua o documento do chat ([chat-biblioteca-ideias.md](chat-biblioteca-ideias.md)): nada aqui está implementado, e tudo abaixo é proposta minha, a não ser onde cito o seu pedido.

## O que eu acho

É a evolução natural do aplicativo, e a biblioteca tem justamente o que a pesquisa aponta como matéria-prima de boas ideias: notas atômicas, relações com tipo e evidência, um grafo de entidades e uma árvore de tópicos. A maioria dos aplicativos de notas só tem semelhança de texto para trabalhar.

Três ressalvas, que guiam o resto do documento:

- **Ideia genérica é o risco principal.** Um modelo de linguagem sozinho escreve ideias plausíveis e parecidas entre si. O remédio que aparece nos sistemas que funcionam é o inverso do que parece natural: primeiro o app acha os encaixes na estrutura da biblioteca, depois o modelo escreve.
- **O valor depende da densidade da biblioteca.** Com poucas relações aceitas, quase nenhuma lente abaixo encontra material. Só dá para saber medindo na sua biblioteca real, depois da F7.
- **Vem depois do chat, não ao lado.** Esta função usa as mesmas ferramentas de leitura e de grafo do chat. Eu a trataria como o terceiro uso da mesma base: Perguntar, Chat, Ideias.

## O que você pediu

| Ponto | O que diz |
|---|---|
| Semente | A pessoa define um tema, uma área de pesquisa ou uma pergunta. |
| Onde procura | Relações já cadastradas, relações entre notas, notas atômicas e conexões do grafo. |
| O que devolve | Propostas de ideias emergentes a partir do tema e do conteúdo do aplicativo. |
| Externo | Pode usar algo de fora, mas sempre avisa o que é externo e não vem da base de conhecimento. |

Chamo de **ideia emergente** uma afirmação, pergunta ou proposta que nenhuma nota diz sozinha, que se apoia em pelo menos dois itens de lugares diferentes da biblioteca e que deixa claro qual foi o salto dado entre eles.

## O que a pesquisa mostra

### De onde vêm ideias novas

| Princípio | O que diz | O que vira no app |
|---|---|---|
| Combinação | Boa parte da criatividade é juntar ideias conhecidas que só tinham ligação indireta (Boden; a "bissociação" de Koestler; a mistura conceitual de Fauconnier e Turner). | Toda ideia nasce de um par ou trio de itens da biblioteca, nunca de um item só. |
| Conhecimento público não descoberto | Se A se liga a B num lugar e B se liga a C em outro, e ninguém ligou A a C, pode haver uma descoberta parada ali (modelo ABC de Swanson, 1986: óleo de peixe e doença de Raynaud). | Procurar pares de notas que compartilham vizinhos e não têm relação entre si. |
| Pontes entre grupos | Quem liga grupos que não se falam tem mais ideias boas (Burt, "buracos estruturais"). | Procurar regiões da biblioteca próximas da semente que quase não se ligam. |
| Base convencional, pitada de incomum | Em 17,9 milhões de artigos, os de maior impacto combinam conhecimento muito convencional com uma pequena intrusão de combinações raras (Uzzi e colegas, 2013). | Ancorar a ideia no que a biblioteca tem de sólido e acrescentar uma só ligação inesperada. |
| Analogia por propósito e mecanismo | Separar "para que serve" de "como funciona" permite achar analogias entre áreas distantes, e isso aumentou a geração de ideias criativas em experimento (Hope e colegas). | Guardar essas duas facetas por nota e comparar por elas, não pelo texto inteiro. |
| Distância certa | Fontes de inspiração muito distantes não são sempre melhores; num estudo de design as mais próximas renderam mais, e num buscador de analogias científicas o sucesso veio de um nível intermediário de semelhança (Chan, Dow e Schunn; Kang e colegas). A evidência é mista. | Preferir distância média e deixar você regular isso. |
| Surpresa | Luhmann tratava o fichário como parceiro de conversa: só há informação quando ele surpreende, por ligações que ninguém planejou. | A função deve surpreender, não resumir. Um resumo do tema é uma falha. |
| Métodos estruturados | SCAMPER (substituir, combinar, adaptar, modificar, dar outro uso, eliminar, inverter), TRIZ (resolver contradições entre parâmetros por princípios inventivos) e análise morfológica (decompor em parâmetros e combinar as opções). | Operadores aplicados sobre uma nota ou um par, como lentes opcionais. |

### Padrões que os sistemas atuais usam

| Padrão | Quem usa | Como funciona |
|---|---|---|
| Caminho no grafo como contexto | SciAgents (MIT) | Sorteia ou escolhe um caminho entre dois conceitos do grafo e entrega esse caminho a agentes que definem os termos, propõem e criticam. Encontrou relações entre áreas tidas como sem ligação. |
| Elo que falta | Descoberta baseada em literatura; SemNet (Krenn e Zeilinger); Tshitoyan e colegas; Sourati e Evans | Prevê quais conceitos ainda não ligados devem se ligar. Funciona até com semelhança de vetores: sugeriu materiais termoelétricos anos antes de serem relatados. |
| Comunidades e lacunas | GraphRAG (Microsoft); InfraNodus | Detecta grupos no grafo e resume cada um (GraphRAG, para perguntas sobre o conjunto todo); ou procura grupos que poderiam se ligar e não se ligam e gera perguntas para preencher a lacuna (InfraNodus). |
| Espalhamento a partir da semente | HippoRAG | Usa os conceitos da pergunta como ponto de partida de um PageRank personalizado no grafo, o que alcança itens a vários saltos numa só busca. |
| Recombinação de facetas | Scideator; MOOSE-Chem | Extrai propósito, mecanismo e avaliação de cada texto e troca uma faceta por vez; ou trata toda hipótese como "contexto + inspirações" buscadas separadamente. |
| Gerar, criticar, ranquear, evoluir | AI co-scientist (Google); ResearchAgent | Agentes separados geram, revisam, disputam um torneio aos pares e refinam as melhores. O próprio Google avisa que a nota do torneio é autoavaliação, não verdade. |
| Checagem de novidade | SciMON; The AI Scientist; Owl (FutureHouse) | Compara a ideia com o que já existe e reescreve até ser nova o bastante, ou responde "alguém já fez isso?". |
| Linha de evolução | Chain of Ideas | Ordena os textos de um assunto como uma cadeia de desenvolvimento e propõe o próximo passo. |
| Interesse pessoal | SciMuse | Gera ideias sob medida para um pesquisador e aprende com as notas que ele dá. Mais de 100 líderes de grupo avaliaram mais de 4 mil ideias. |
| Interface de cocriação | Luminate; CoQuest; IdeaSynth | Mostrar as dimensões do espaço de ideias em vez de uma resposta única; ir devagar de propósito para a pessoa manter o controle; tratar a ideia como facetas num quadro. |

### O que já existe

| Aplicativo | O que faz | Diferença para o que você descreveu |
|---|---|---|
| InfraNodus | Transforma texto em rede de conceitos, acha lacunas estruturais e usa IA para gerar perguntas que as preencham. Tem API e servidor MCP. | É o mais próximo. Trabalha com coocorrência de palavras, sem notas atômicas, relações tipadas ou evidência por trecho. Os resultados são afirmações do fabricante. |
| NotebookLM (Google) | Responde com citações sobre as fontes do caderno, faz mapa mental, resumo em áudio e pesquisa na web. | Explica e resume o que está lá. Não tem grafo próprio nem função de propor ideias a partir de ligações. |
| Obsidian com Smart Connections e similares | Mostra notas semanticamente próximas da nota aberta e manda essas conexões para um chat. | Acha conexões; a ideia fica por conta do usuário. |
| Recall | Extrai palavras-chave, monta um grafo, acha o caminho mais curto entre dois nós e reaparece com o conteúdo salvo durante a navegação. | Redescoberta, não geração. |
| Reor, Khoj | Notas ou "segundo cérebro" com modelos locais, ligação automática por semelhança e perguntas sobre as notas. | Mesma base local, sem etapa de ideias. |
| AI co-scientist, FutureHouse, The AI Scientist, SciAgents | Geram hipóteses científicas sobre a literatura publicada. | Feitos para laboratórios e para a literatura do mundo, não para a biblioteca de uma pessoa. |

Não encontrei um aplicativo que junte as três coisas: uma base pessoal curada com relações tipadas e evidência, geração de ideias guiada por essa estrutura e a origem de cada parte à vista. É uma conclusão da busca que fiz, não uma certeza: o mercado muda rápido e parte das fontes são comparativos de blog.

### Avisos da pesquisa

- **Parece novo, mas não se sustenta.** Num estudo com mais de 100 pesquisadores, ideias de modelo foram julgadas mais novas que as de especialistas. No seguimento, em que 43 especialistas executaram as ideias, as notas das ideias de modelo caíram bem mais e a vantagem sumiu ou se inverteu em várias medidas (Si, Hashimoto e Yang).
- **Pouca variedade.** Sem técnica, um conjunto de ideias de modelo é menos diverso que o de um grupo de pessoas; pedir raciocínio em etapas aproxima, sem igualar (Meincke, Mollick e Terwiesch). Com ajuda de IA, cada texto fica melhor e o conjunto fica mais parecido entre si (Doshi e Hauser).
- **O modelo julga mal as próprias ideias.** A checagem de novidade do The AI Scientist foi considerada fraca por avaliadores independentes, e os ranqueadores automáticos concordam pouco com pessoas.
- **Candidatos demais.** No modelo ABC o número de termos intermediários cresce depressa e avaliar a saída é difícil.

## Como funcionaria no Memora Eterna

### O princípio

**O app acha os encaixes, o modelo escreve.** A busca dos candidatos é cálculo sobre o banco (relações, grafo, vetores, árvore), repetível e sem custo de modelo. O modelo entra para redigir a ideia a partir de um encaixe concreto e, numa passagem separada, para criticá-la. É a mesma divisão que o app já segue em outros lugares: a árvore de tópicos decide por vetores e o modelo só nomeia e escreve.

### O ciclo de uma sessão

1. **Semente.** Você escreve um tema, uma área ou uma pergunta, ou aponta um item da biblioteca (nota, tópico, entidade, fonte). Pode dizer o objetivo: um artigo, uma decisão, um projeto.
2. **Vizinhança.** A busca atual ancora a semente em notas, entidades e tópicos; o app monta o pedaço da biblioteca em volta, a até dois saltos, incluindo notas próximas por significado que ainda não têm relação.
3. **Encaixes.** Cada lente (abaixo) procura os seus padrões nesse pedaço e devolve candidatos com os itens envolvidos.
4. **Escolha.** O app ordena, tira os parecidos e garante variedade: lentes diferentes, regiões diferentes, distância média.
5. **Redação.** Para cada encaixe escolhido o modelo lê as notas e os trechos e escreve um cartão de ideia.
6. **Crítica.** Outra chamada confere se as premissas dizem mesmo o que o cartão afirma, se a ideia já existe na biblioteca e se é só um resumo. O que não passa é descartado e contado.
7. **Você decide.** Guardar, descartar, pedir mais como esta, desenvolver no chat.

### As lentes

Cada lente é um jeito de achar ideias. As quatro primeiras usam só o que a biblioteca já tem.

| Lente | O que procura na biblioteca | O que o modelo escreve |
|---|---|---|
| Tensão | Notas ligadas por "contradiz", perto da semente. | Em que condição as duas valem, ou qual pergunta decidiria entre elas. |
| Elo que falta | A ligada a B, B ligada a C, sem relação entre A e C (por notas ou por entidades em comum). | A hipótese que ligaria A a C, com o intermediário à vista. |
| Ponte | Dois ramos da árvore ou dois grupos do grafo próximos da semente, com poucas relações entre si. | Uma ideia ou pergunta que conecta os dois grupos. |
| Cadeia | Sequências de "depende de" e "estende". | O próximo passo da cadeia, ou a premissa que falta no meio dela. |
| Analogia | Notas de tópicos distantes com o mesmo propósito e mecanismo diferente, ou o inverso. | O que a solução de um lado sugere para o outro. |
| Recombinação | Facetas de várias notas dispostas numa grade de opções. | Combinações que nenhuma nota tem, com a justificativa. |
| Lacuna | Entidades muito citadas sem nota própria, tópicos com muitas fontes e poucas notas, perguntas suas sem resposta sustentada. | Perguntas de pesquisa e o que valeria ler. |
| Operadores | Uma nota ou um par escolhido. | Variações por SCAMPER ou por contradição do TRIZ. |
| Externa | A semente e os encaixes já encontrados. | Um conceito, método ou analogia de fora que encaixa, marcado como externo. |

Exemplo inventado, só para mostrar a forma: com a semente "sono e memória", a lente Elo que falta acha uma nota sobre consolidação durante o sono e outra sobre repetição espaçada, as duas ligadas à entidade "reativação" e sem relação entre si. O cartão proporia espaçar as revisões em função das noites de sono, citaria os dois trechos e marcaria a proposta como inferência.

### Conjunto de funções

As ferramentas de leitura são as do documento do chat (Buscar, Abrir nota, Abrir trecho, Vizinhos, Seguir relação, Caminho, Estrutura). As novas:

| Função | O que devolve | Usa modelo? |
|---|---|---|
| Resolver semente | As notas, entidades e tópicos em que a semente se ancora. | Não |
| Mapear vizinhança | O pedaço da biblioteca em volta: notas, relações com tipo, entidades, tópicos e vizinhos por significado sem relação. | Não |
| Achar tensões | Pares em contradição, com as evidências dos dois lados. | Não |
| Achar elos que faltam | Trios A, B, C sem a ligação A–C, ordenados por força dos dois lados. | Não |
| Achar pontes | Pares de grupos próximos da semente e pouco ligados entre si, com as notas de borda. | Não |
| Achar cadeias | Sequências de dependência ou extensão e os seus pontos de quebra. | Não |
| Achar lacunas | Entidades sem nota, tópicos ralos, perguntas sem resposta. | Não |
| Extrair facetas | Propósito, mecanismo, contexto e evidência de uma nota, guardados enquanto a nota não mudar. | Sim |
| Achar analogias | Pares de notas distantes com uma faceta igual e outra diferente. | Não (depois das facetas) |
| Escrever ideia | Um cartão a partir de um encaixe e dos itens lidos. | Sim |
| Criticar ideia | Veredito sobre apoio, novidade interna e trivialidade. | Sim |
| Checar novidade interna | Se a biblioteca já tem nota ou relação que diz o mesmo. | Não (busca) |
| Checar fora | O que o modelo ou a web dizem sobre a ideia, marcado como externo. | Sim |
| Guardar ideia | Grava o cartão com todas as origens. | Não |

O código de hoje não calcula grupos nem centralidade no grafo (foi o que uma busca rápida mostrou, em 08/12), então Achar pontes e Estrutura são peças novas.

### O cartão de ideia

- **Enunciado:** uma ou duas frases.
- **Tipo:** a lente que a gerou.
- **Como surgiu:** o encaixe desenhado, por exemplo "nota A, contradiz, nota B".
- **Base:** as notas e os trechos exatos, clicáveis, como no Perguntar.
- **O salto:** a parte que é inferência, separada da base.
- **Externo:** o que veio de fora, com a fonte quando for da web.
- **Novidade:** nova para a sua biblioteca, e, só se a checagem externa rodou, o que se achou fora.
- **Próximo passo:** uma pergunta, uma leitura ou um teste.
- **Ações:** guardar, descartar, mais como esta, desenvolver no chat, virar nota sua.

### Três origens, sempre à vista

| Origem | O que é | Como aparece |
|---|---|---|
| Biblioteca | O que as suas notas e fontes dizem. | Com citação do trecho. |
| Inferência | O salto que o modelo deu entre itens da biblioteca. | Marcada como inferência, sem citação. |
| Externo | Conhecimento do modelo ou resultado da web. | Marcado como externo, com a fonte quando houver. |

Uma ideia nova, por definição, não está na biblioteca. O que dá para comprovar são as premissas; o salto é sempre inferência, e o cartão não deve escondê-lo atrás de uma citação.

O uso de fora teria três níveis, escolhidos por sessão: **só biblioteca** (o padrão), **biblioteca e conhecimento do modelo**, **biblioteca e web**. No terceiro, o app mostra o que saiu, como proposto para o chat.

### Onde mora no app

- **Sessão de ideias:** uma entrada própria, com a semente e os níveis leve, moderada e profunda do chat (mais passos, mais lentes, leitura mais funda).
- **A partir daqui:** um comando numa nota, num tópico ou num ramo do grafo, que abre a sessão com aquele item como semente.
- **Dentro do chat:** o chat chama as mesmas funções quando você pede ideias, e um cartão pode virar conversa.
- **Modo passivo, bem depois:** o Jardineiro propõe poucas ideias na Caixa de entrada quando a biblioteca muda, desligado por padrão e dentro do orçamento.

### O que fica guardado

- **Ideia é um objeto próprio,** separado de nota atômica. A nota vem de uma fonte com evidência; a ideia é especulação com premissas citadas.
- **Ideia nunca vira evidência.** Ela não entra na busca do Perguntar como se fosse fonte, não participa do pareamento de relações e não serve de base para outra ideia sem aviso. Sem isso a biblioteca passa a confirmar a si mesma.
- **Virar nota é ato seu.** Promovida por você, a ideia vira nota humana, protegida como as outras.
- **Sessão como a pergunta de hoje:** fica o que você guardar; o resto pode ser apagado e some com a limpeza de privacidade.

### Como evitar ideia genérica

- **Estrutura antes do modelo:** o candidato nasce de um encaixe real da sua biblioteca.
- **Poucas e boas:** cinco a sete cartões por sessão, não cinquenta.
- **Variedade por regra:** cota por lente e por região, e retirada de cartões parecidos por vetor.
- **Distância regulável:** um controle de "perto" a "longe", com o padrão no meio.
- **Crítico separado do autor,** com direito de descartar.
- **Rótulo honesto:** "nova para a sua biblioteca" nunca aparece como "nova no mundo".
- **Aprender com você:** guardar e descartar ajustam quais lentes e distâncias aparecem primeiro.

## O que precisa ser construído

| Peça | Depende de | Observação |
|---|---|---|
| Ferramentas de leitura e de grafo | Passos 2 e 3 do chat | Compartilhadas. Sem elas esta função não começa. |
| Funções de encaixe (tensão, elo, cadeia, lacuna) | Banco atual | Consultas sobre o que já existe; sem modelo. |
| Grupos e pontes no grafo | Novo cálculo | Pode começar pelos ramos da árvore de tópicos, que já são grupos. |
| Facetas por nota | Chamada de modelo por nota | Custo real. Extrair só das notas da vizinhança e guardar. |
| Ideias guardadas e a tela | Novo objeto e nova superfície | Com os estados de carregando, vazio, erro e pronto. |
| Checagem externa | Escolha de privacidade | Por último. |

## Ordem sugerida de construção

1. Sessão mínima: semente, vizinhança, três lentes que não precisam de nada novo (Tensão, Elo que falta, Ponte pelos ramos da árvore), cartões com as origens. Sem nada externo.
2. Guardar, descartar e desenvolver no chat.
3. Medir na sua biblioteca: quantos encaixes cada lente acha e quantos cartões você guarda.
4. Cadeia e Lacuna.
5. Facetas, Analogia e Recombinação.
6. Externo: primeiro o conhecimento do modelo, depois a web.
7. Modo passivo no Jardineiro.
8. Aprender com os seus vereditos.

## Perguntas em aberto

- [ ] Ideia é um objeto próprio, como proponho, ou uma nota com marca especial?
- [ ] O externo inclui a web ou só o conhecimento do modelo? A escolha é por sessão?
- [ ] Quantos cartões por sessão, e a sessão pode continuar de onde parou?
- [ ] Deve funcionar com modelo local? A redação e a crítica ficam mais fracas nele.
- [ ] Você quer o modo passivo, com o Jardineiro sugerindo ideias sem pedido?
- [ ] A semente pode ser um texto colado ou um arquivo que ainda não está na biblioteca?
- [ ] Como julgar se a função presta: só pelos seus vereditos, ou também por um teste fixo na biblioteca de referência?
- [ ] As chamadas contam no limite diário do Jardineiro ou têm teto próprio por sessão?
- [ ] Que nome aparece no menu?

## Fontes

Pesquisa feita em 08/12/2026. Li resumos e trechos, não os artigos inteiros; os números citados vêm deles.

Teoria e evidência sobre ideias:

- Boden, "Computer Models of Creativity": <https://ojs.aaai.org/index.php/aimagazine/article/view/2254>
- Mistura conceitual e bissociação: <https://en.wikipedia.org/wiki/Conceptual_blending>
- Descoberta baseada em literatura (revisões): <https://arxiv.org/pdf/2506.12385>, <https://peerj.com/articles/cs-235>, <https://pmc.ncbi.nlm.nih.gov/articles/PMC5771422>
- Burt, "Structural Holes and Good Ideas": <https://www.journals.uchicago.edu/doi/10.1086/421787>
- Uzzi e colegas, "Atypical Combinations and Scientific Impact": <https://www.kellogg.northwestern.edu/faculty/uzzi/htm/papers/Science-2013-Uzzi-468-72.pdf>
- Hope e colegas, "Accelerating Innovation Through Analogy Mining": <https://arxiv.org/pdf/1706.05585>
- Kang e colegas, "Augmenting Scientific Creativity with an Analogical Search Engine": <https://arxiv.org/abs/2205.15476>
- Chan, Dow e Schunn, fontes de inspiração próximas e distantes: <https://joelchan.github.io/files/2014-desstudies-nearfar-in-press.pdf>
- Luhmann, "Communicating with Slip Boxes": <https://zettelkasten.de/communications-with-zettelkastens/>
- SCAMPER: <https://ixdf.org/literature/topics/SCAMPER>
- TRIZ (guia da OMPI): <https://www.wipo.int/export/sites/www/tisc/en/docs/tisc-toolkit-triz-description.pdf>

Sistemas e padrões:

- SciAgents: <https://arxiv.org/abs/2409.05556>
- Krenn e Zeilinger, SemNet: <https://arxiv.org/abs/1906.06843>
- Tshitoyan e colegas: <https://doi.org/10.1038/s41586-019-1335-8>
- Sourati e Evans: <https://doi.org/10.1038/s41562-023-01648-z>
- GraphRAG: <https://arxiv.org/pdf/2404.16130>
- HippoRAG: <https://arxiv.org/html/2405.14831v3>
- Scideator: <https://arxiv.org/abs/2409.14634>
- MOOSE-Chem: <https://arxiv.org/abs/2410.07076>
- Chain of Ideas: <https://arxiv.org/pdf/2410.13185v4>
- ResearchAgent: <https://arxiv.org/abs/2404.07738>
- SciMON: <https://arxiv.org/abs/2305.14259v7>
- SciMuse: <https://arxiv.org/abs/2405.17044>
- AI co-scientist: <https://research.google/blog/accelerating-scientific-breakthroughs-with-an-ai-co-scientist/>, <https://deepmind.google/blog/co-scientist-a-multi-agent-ai-partner-to-accelerate-research/>
- The AI Scientist e uma avaliação independente: <https://sakana.ai/ai-scientist/>, <https://arxiv.org/abs/2502.14297>
- FutureHouse: <https://www.futurehouse.org/news/launching-futurehouse-platform-ai-agents>
- Luminate, CoQuest, IdeaSynth: <https://arxiv.org/pdf/2310.12953>, <https://arxiv.org/pdf/2310.06155>, <https://arxiv.org/html/2410.04025v2>

Avisos:

- Si, Yang e Hashimoto, "Can LLMs Generate Novel Research Ideas?": <https://arxiv.org/pdf/2409.04109>
- Si, Hashimoto e Yang, "The Ideation-Execution Gap": <https://arxiv.org/pdf/2506.20803>
- Meincke, Mollick e Terwiesch, "Prompting Diverse Ideas": <https://arxiv.org/pdf/2402.01727>
- Doshi e Hauser: <https://pmc.ncbi.nlm.nih.gov/articles/PMC11244532>

Aplicativos:

- InfraNodus: <https://infranodus.com/use-case/ai-research-assistant>, <https://infranodus.com/use-case/visualize-knowledge-graphs-pkm>
- NotebookLM: <https://9to5google.com/2025/03/27/notebooklm-mind-map/>, <https://techcrunch.com/2025/11/13/googles-notebooklm-adds-deep-research-tool-support-for-more-file-types>
- Smart Connections: <https://www.github.com/brianpetro/obsidian-smart-connections>
- Recall: <https://chromewebstore.google.com/detail/ldbooahljamnocpaahaidnmlgfklbben>
- Reor: <https://github.com/reorproject/reor>
- Khoj: <https://github.com/khoj-ai/khoj>
