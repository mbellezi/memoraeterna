# Chat da biblioteca: modelo inicial de ideias

· 2026-11-28 · Marcos

Um chat no estilo ChatGPT que responde a partir da sua biblioteca, pede mais dados por conta própria quando precisa e, numa segunda etapa, altera a biblioteca por conversa, sempre com proposta e desfazer. É um esboço para depois da F7: nada aqui está implementado.

## O que já está decidido e o que é proposta

As linhas "Decidido" são escolhas suas na conversa de 28/11. As linhas "Proposta" são sugestões minhas que você ainda não confirmou.

| Ponto | Situação | O que diz |
|---|---|---|
| Base da resposta | Decidido | O chat usa a busca que já existe para trazer informação ao contexto antes de responder. |
| Sugestões | Decidido | Notas e relações que não entraram no contexto aparecem como sugestões, com título ou resumo muito breve. |
| Pedidos de dados | Decidido | O próprio chat pede o que faltar (notas, trechos, evidências, resumos, textos integrais) por ferramentas. |
| Precedência | Decidido | Ele responde com a biblioteca e com o conhecimento do modelo; a informação local tem precedência. |
| Visuais | Decidido | Ele pode explicar com SVG ou com os grafos que o app já tem. |
| Perguntar | Decidido | O Perguntar continua para coisas rápidas, com a opção de transformar a resposta em chat. |
| Onde mora | Decidido | O chat é uma nova opção no menu lateral. |
| Profundidade | Decidido | Teto de passos configurável nas configurações do chat, mais um seletor leve, moderada ou profunda. |
| Modo automático | Decidido | Fica para depois. |
| Segunda etapa | Decidido | Alterar a biblioteca por linguagem natural, por ferramentas ou MCP, sempre com regras e desfazer. |
| Grafo | Proposta | Ferramentas fixas de vizinhança e de caminho, em vez de consulta livre ao grafo. |
| Origem visível | Proposta | Cada afirmação mostra se veio da biblioteca (com citação) ou do modelo. |
| Proposta antes de aplicar | Proposta | Na segunda etapa o chat monta um plano legível e só aplica depois da sua confirmação. |
| Privacidade | Proposta | A escolha de enviar ou não dados à nuvem vale por conversa, e o chat mostra o que saiu. |

## O que o app já tem e o que falta

A peça nova principal é o ciclo em que o modelo pede dados e o app entrega: hoje nenhuma chamada ao modelo usa ferramentas. O resto se apoia em partes que já existem, lidas no código em 28/11.

| Parte | Hoje | Para o chat |
|---|---|---|
| Busca de trechos | Soma seis sinais (texto, título, conceito, nota, entidade, relação) mais a busca por significado. | Serve como está para a primeira busca de cada mensagem. |
| Resposta citada | Cada afirmação do Perguntar aponta para o trecho exato; a resposta é recusada se citar o que não leu. | A mesma regra vale no chat. |
| Resumos | Descrições curtas das notas e textos de visão geral dos tópicos. | São o material das sugestões. |
| Grafo | Entidades ligadas a trechos, entidades ligadas entre si, notas ligadas a entidades. Relações tipadas entre notas, com texto de explicação. | Usado só para ordenar trechos, a um salto. O modelo ainda não vê as ligações. |
| Desfazer | Mudanças do Jardineiro em tópicos, relações e visões gerais ficam registradas com desfazer exato e nível de risco. | Base da segunda etapa. Edição de texto de nota e exclusão não estão nesse mecanismo. |
| Memória de conversa | Não existe. O campo "Seguir perguntando" envia só o texto novo e o escopo. | A construir. |
| Ferramentas para o modelo | Não existem. Cada chamada é uma ida e volta. | A construir. |
| MCP | Não existe. | A construir, por último. |

## Como uma resposta é montada

Cada mensagem começa pela busca atual; o modelo recebe os trechos e uma lista curta de sugestões, pede mais dados enquanto faltar algo e só então responde.

> [Diagrama "ciclo de uma resposta · 4 passos, 1 decisão, 1 volta" — não copiado para este arquivo; está no documento original.]

O ciclo de pedidos é a parte nova. Cada volta gasta um passo do nível escolhido; ao chegar ao teto, o chat responde com o que tem e diz o que faltou ler.

## Ferramentas de leitura

O modelo chama ferramentas com parâmetros fixos; ele não escreve a consulta ao banco. Isso mantém o chat seguro, testável e com custo previsível.

| Ferramenta | O que devolve | A partir do nível |
|---|---|---|
| Buscar | Trechos e notas para um texto de busca, no escopo da conversa. | Leve |
| Abrir resumo | Descrição curta de uma nota ou visão geral de um tópico. | Leve |
| Abrir trecho | O trecho citado, com o que vem antes e depois. | Leve |
| Abrir nota | A nota inteira, com as evidências dela. | Moderada |
| Ver tópico | O que está sob um tópico: subtópicos e notas, por título. | Moderada |
| Vizinhos | O que está ligado a uma nota ou entidade, com o tipo da relação e a explicação. | Moderada |
| Seguir relação | Só as ligações de um tipo: contradiz, depende de, é exemplo de, apoia, estende, esclarece. | Moderada |
| Caminho | A cadeia que liga duas notas ou entidades. | Profunda |
| Estrutura | Notas mais conectadas de um tópico, notas isoladas, pontes entre dois ramos. | Profunda |
| Abrir texto integral | O texto completo de uma fonte, em partes. | Profunda |

Regras do grafo:

- **No máximo dois saltos**, com teto de resultados e peso menor para entidades muito comuns (esse peso já existe na busca).
- **Relação sugerida não é fato:** as que você aceitou valem mais que as só sugeridas pelo Jardineiro, e o chat diz qual é qual.
- **Relação aponta, trecho comprova:** a ligação diz onde ler; a afirmação continua precisando citar o trecho.
- **Aviso de contradição:** se o que o chat vai afirmar tem uma nota ligada por "contradiz", isso entra na resposta sem você pedir.

## Níveis de busca

Cada nível é um pacote completo, não só um número de passos. Os números abaixo são ponto de partida para discutir, não medição.

| | Leve | Moderada | Profunda |
|---|---|---|---|
| Passos (teto) | 2 | 6 | 12 a 15 |
| Busca | Uma só, como o Perguntar hoje. | Reformula a pergunta se a primeira busca vier fraca. | Divide a pergunta em subperguntas e busca cada uma. |
| Grafo | Não segue. | Vizinhos a um salto. | Dois saltos e caminho entre itens. |
| Leitura | Resumos e trechos. | Notas inteiras. | Texto integral das fontes quando preciso. |
| Conferência final | Não. | Não. | Relê cada afirmação contra o trecho citado. |

- **O nível é teto, não meta:** o chat para assim que tiver o suficiente, mesmo na profunda.
- **Seletor ao lado do campo de mensagem:** o padrão vem das configurações do chat, e dá para trocar numa mensagem só.
- **Continuar a busca:** ao bater no teto sem ter tudo, o chat diz o que faltou ler e oferece seguir de onde parou.
- **Custo e tempo à vista:** cada nível mostra uma estimativa, e a resposta mostra quantos passos usou.
- **Números finos numa seção avançada:** os três níveis são a escolha principal; o teto de passos de cada um se ajusta nas configurações.
- **Modo automático:** o chat escolher o nível pela pergunta fica para depois.

## Visuais e forma da resposta

O chat mostra dados reais com os componentes do próprio app e usa SVG livre só para esquemas conceituais.

- **Componentes do app primeiro:** o modelo pede "o grafo deste ramo", "este pedaço da árvore" ou "uma linha do tempo destas notas", e o app desenha com os dados da biblioteca, clicáveis e na paleta.
- **SVG do modelo como exceção:** serve para explicar uma ideia, não para mostrar a biblioteca. Aparece marcado como ilustração, porque é onde o modelo pode desenhar itens que não existem.
- **Origem de cada afirmação:** o que vem da biblioteca aparece com citação; o que vem do conhecimento do modelo aparece marcado como tal.
- **Divergência dita em voz alta:** quando a biblioteca e o modelo discordam, o chat mostra os dois lados e segue a biblioteca.
- **Conversas guardadas:** cada conversa fica salva como as perguntas ficam hoje, com o escopo fixado (biblioteca, tópico ou fontes) e os turnos antigos resumidos.
- **Do Perguntar para o chat:** ao transformar, a pergunta, a resposta, as citações e o escopo entram como o primeiro turno.

## Segunda etapa: alterar a biblioteca por conversa

O chat nunca altera direto: ele propõe, você confirma, e tudo o que for aplicado pode ser desfeito.

1. Você pede em linguagem natural: reordenar, mover tópicos, reestruturar, mudar notas ou relações.
2. O chat monta um plano legível, por exemplo "mover 12 notas, renomear 2 tópicos", com o que muda e o nível de risco.
3. Você confirma, ajusta ou recusa.
4. O app aplica e registra a mudança no mesmo registro com desfazer que o Jardineiro usa.
5. Um clique desfaz o conjunto inteiro.

Regras:

- **Notas precisam de base nova:** o desfazer de hoje cobre tópicos, relações e visões gerais. Edição de texto de nota e exclusão precisam de um registro próprio antes de o chat tocar nelas.
- **Nada permanente pelo chat:** exclusão vai sempre para uma lixeira.
- **Limite por lote:** um pedido grande é dividido em partes que você confirma uma a uma.
- **Texto importado é não confiável:** uma página da web guardada pode conter instruções escondidas. Por isso toda ferramenta de escrita exige a sua confirmação, sem exceção.
- **Um escritor por vez:** o chat não aplica mudanças enquanto o Jardineiro está alterando a mesma parte.
- **MCP por último:** primeiro as ferramentas internas; depois o mesmo conjunto exposto por MCP, começando só com leitura, para outros assistentes consultarem a sua biblioteca.

## Ordem sugerida de construção

Cada passo entrega algo usável sozinho, do menor risco para o maior.

1. Conversa com memória sobre a busca atual, no menu lateral, com "transformar em chat" a partir do Perguntar.
2. Ferramentas de leitura em camadas e o seletor leve, moderada ou profunda.
3. Ferramentas do grafo: vizinhos, seguir relação, caminho.
4. Visuais com os componentes do app.
5. Propostas de mudança sobre tópicos e relações, com confirmação e desfazer.
6. Registro com desfazer para notas; depois, mudanças em notas pelo chat.
7. MCP, primeiro só leitura.

## Perguntas em aberto

- [ ] O chat deve funcionar também com modelo local? O ciclo de ferramentas fica bem mais fraco nele.
- [ ] Quais os tetos de passos de cada nível? Os números 2, 6 e 12 a 15 são um palpite inicial.
- [ ] O SVG escrito pelo modelo entra na primeira versão ou só os componentes do app?
- [ ] A escolha de privacidade é por conversa, como proposto, ou uma só para o chat todo?
- [ ] Relações só sugeridas pelo Jardineiro entram nas sugestões do chat ou só as aceitas?
- [ ] Uma resposta do chat pode virar nota? Hoje perguntar nunca altera as notas.
- [ ] As chamadas do chat contam no mesmo limite diário do Jardineiro ou têm um limite próprio?
