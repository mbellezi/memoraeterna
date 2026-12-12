# Ideias emergentes: proposta

· 2026-12-08 · Marcos

[F8 review and the owner's decision on correcting arrows · 2026-12-12](design/f8-emergent-ideas.md)

Uma função que parte de uma semente sua (um tema, uma área de pesquisa ou uma pergunta), percorre as notas, as relações e o grafo da biblioteca e devolve pistas e ideias que nenhuma nota diz sozinha, sempre marcando o que não vem da biblioteca. Esta é a versão final depois de seis passadas de revisão, registradas em [ideias-emergentes-passadas.md](ideias-emergentes-passadas.md). Continua o documento do chat ([chat-biblioteca-ideias.md](chat-biblioteca-ideias.md)). É um esboço para depois da F7: nada aqui está implementado.

## Em uma página

### O que é

- **Pista:** uma ligação que o app encontra por cálculo na biblioteca e mostra numa frase fixa, sem IA. Exemplo de forma: "A e C não têm relação, mas as duas se ligam a B".
- **Ideia:** o que você escreve a partir de uma pista, ou o que o modelo escreve a seu pedido. Fica guardada como objeto próprio, separado das notas.

A função mostra primeiro as pistas em volta da semente. Você escolhe quais desenvolver.

### As suas decisões e como a proposta as cumpre

| Decisão sua | Como está na proposta |
|---|---|
| A semente é um tema, uma área de pesquisa ou uma pergunta. | Um campo só, que aceita também um item da biblioteca. |
| Procurar nas relações cadastradas, nas notas atômicas e nas conexões do grafo. | Os três tipos de pista da primeira versão usam exatamente isso. |
| Pode usar algo de fora, sempre avisando o que é externo. | Toda frase que não se apoia num trecho citado sai marcada "fora da biblioteca". Quem aplica a marca é o app, não o modelo. |
| A Tensão fica. | Está na primeira versão, mesmo achando zero hoje. |
| Destino próprio no menu lateral. | A função mora num destino "Ideias". |
| Nada é construído agora. | Tudo é para depois da F7. |

### O que eu acho

Vale seguir, com uma condição: testar antes de construir.

- **A parte em que mais confio é a pista sem modelo.** É barata, não inventa nada e funciona com a IA desligada. Ainda assim não foi testada.
- **A parte incerta é a ideia escrita pelo modelo.** Pode não sair melhor do que pedir ideias ao chat. Não achei estudo que mostre isso funcionando numa biblioteca pessoal.
- **A biblioteca precisa crescer.** Com 74 notas há pouco o que achar. A função amadurece com ela.

### Primeira versão

- Destino "Ideias" no menu lateral, com o campo da semente.
- Mapa de pistas de três tipos: Tensão, Elo que falta e Ponte.
- Em cada pista: "pensar eu mesmo", "escrever por mim" e "não interessa".
- Ideias guardadas, com as duas marcas de origem.
- Memória das pistas já dispensadas.
- Sem web, sem níveis de profundidade, sem modo passivo.

### Antes de construir

Um experimento sem interface: um roteiro gera pistas e cartões sobre sementes da sua biblioteca, e você avalia às cegas contra a alternativa simples. Ele decide se a parte escrita por modelo vale a construção. Está detalhado abaixo.

### O que você precisa decidir primeiro

- O tamanho mínimo da biblioteca para rodar o experimento.
- As barras do experimento, e que resultado encerra a função inteira.
- Se pares que o pareador julgou abaixo da barra podem aparecer como pista.
- O que acontece com uma ideia guardada quando a fonte que ela cita é apagada.
- Se uma ideia pode virar nota, já que hoje toda nota exige fonte.

A lista completa está em "Decisões que faltam".

## A tese e a objeção mais forte

**A tese:** o app acha as pistas por cálculo, e o modelo só escreve e confere. O cálculo é repetível, não custa chamada e prende a ideia a algo que existe na sua biblioteca.

**A objeção,** que saiu da própria medição:

- A estrutura em que o cálculo se apoia já é saída de modelo. Na biblioteca de teste, 78 de 80 relações são sugestões do pareador que ninguém revisou, e 49 delas são do tipo "estende".
- Mais da metade dos elos que faltam não é inédita. Dos 113 trios abertos, 62 têm o par A–C já lido pelo pareador e deixado de fora. No caso clássico da pesquisa, ninguém tinha lido A e C juntos.
- Então o valor da ideia vem do salto que o modelo dá, e é nesse salto que nascem as ideias genéricas.

**O que fica de pé:**

- 35 dos 113 trios ligam fontes diferentes e nunca foram julgados. São os candidatos mais parecidos com o caso clássico.
- O pareador responde a outra pergunta. Ele julga se duas notas têm relação direta; a pista pergunta o que se conclui de A e C sabendo que as duas passam por B. Esta é a minha leitura, não um resultado.

Nenhum dos dois pontos é prova. Por isso o experimento vem antes, e relata os dois grupos em separado: pares nunca julgados e pares julgados abaixo da barra.

## Como funciona

### Tipos de pista da primeira versão

| Tipo | O que o app procura | Frase da pista | Medido hoje na biblioteca de teste |
|---|---|---|---|
| Tensão | Notas perto da semente ligadas por "contradiz". | "A e B se contradizem." | 0 |
| Elo que falta | A e C sem relação, com vizinhos em comum por relação ou com duas ou mais entidades raras em comum. Inclui a leitura em cadeia: "A estende B, B estende C". | "A e C não têm relação, mas as duas se ligam a B." | 113, dos quais 35 entre fontes e nunca julgados |
| Ponte | Dois ramos da árvore perto da semente, com entidades em comum e quase nenhuma relação entre si. | "Os ramos X e Y falam de E e quase não se ligam." | 6 de 21 pares de ramos |

Regras comuns aos três:

- **Duas fontes.** As premissas vêm de pelo menos duas fontes diferentes. Ligar duas notas do mesmo livro é repetir o autor.
- **Ordenação: relevância vezes inesperado.** A surpresa fica na ligação; as pontas devem ser notas bem apoiadas.
- **Força da premissa em degraus.** Relação mantida por você, depois aplicada, depois sugerida. Dentro de cada degrau, a faixa que o pareador já guarda. A pista mostra o degrau.
- **Entidade comum pesa menos.** Sem isso, a função só devolve os assuntos gerais.
- **Pista dispensada não volta.** Uma já vista só volta se algo nela mudou.

### Uma sessão

1. Você escreve a semente ou aponta um item da biblioteca.
2. O mapa de pistas aparece, agrupado por tipo, com a contagem de cada um. A Tensão aparece mesmo com zero.
3. Em cada pista há três ações: "pensar eu mesmo" abre uma ideia em branco com as premissas anexadas; "escrever por mim" chama o modelo; "não interessa" dispensa a pista.
4. "Escrever por mim" mostra a estimativa antes, faz duas chamadas (escrever e conferir o apoio) e devolve o cartão. Se a conferência falha, há uma reescrita. Se falha de novo, o cartão não aparece e a pista continua lá.
5. Você guarda ou descarta.

Os estados da tela:

- **Vazio que ensina.** Vai ser comum no começo. A tela diz por quê ("as notas sobre isso vêm de uma única fonte") e sugere o que importar.
- **Carregando.** As pistas saem quase na hora. Uma semente em texto precisa de um vetor local, que pode esperar na fila.
- **Erro.** Se o modelo falha ou está desligado, as pistas continuam úteis.

### A ideia na tela

- **Enunciado:** uma ou duas frases.
- **Como surgiu:** a pista que deu origem.
- **Da biblioteca:** as premissas, cada uma ligada ao trecho exato. O app valida que a citação aponta para um trecho que foi entregue ao modelo, e a segunda chamada confere se o trecho sustenta a frase.
- **Fora da biblioteca:** todo o resto, isto é, o salto e o próximo passo. Sai marcado como raciocínio e conhecimento do modelo. Quando algo for buscado de fora de propósito, leva também a fonte.
- **Estado das premissas:** "uma premissa mudou" quando uma nota citada foi editada, substituída ou apagada.

São duas marcas, não três. A proposta anterior separava "inferência" de "externo", mas o salto sempre usa o que o modelo sabe, e um modelo não rotula bem o próprio conhecimento. A regra mecânica cumpre melhor o seu pedido: o que não tem trecho citado nunca passa por conteúdo da biblioteca.

### O que fica guardado

- **Ideia é um objeto próprio,** separado de nota atômica. A nota vem de uma fonte com evidência; a ideia é especulação com premissas citadas.
- **Ideia nunca vira evidência.** Fica no mesmo buscador, com um filtro de tipo desligado por padrão, e não entra no Perguntar nem no pareamento. Sem isso a biblioteca passa a confirmar a si mesma.
- **Ideia cita por referência** e não copia trechos, para que apagar uma fonte apague mesmo o texto.
- **Memória de pistas** vistas e dispensadas.
- **Sessão como a pergunta de hoje:** fica o que você guardar; o resto pode ser apagado.

## O que a medição mostrou

Contagens feitas em cópias temporárias da sua biblioteca de teste (7 fontes, 74 notas) e da de referência (160 notas). As duas são pequenas: os números mostram proporções, não o comportamento em escala. Ninguém leu os candidatos; as contagens dizem que há o que ordenar, não que é bom.

| Conclusão | Base | Tipo |
|---|---|---|
| Quase nada foi revisado: 2 de 80 relações aceitas, todas na faixa "sugerir". | Teste | Medido |
| "Estende" domina: 49 de 80 relações. | Teste | Medido |
| Nenhuma relação "contradiz" nas duas bibliotecas. | Teste e referência | Medido |
| Elo que falta tem material: 113 trios abertos; 62 entre fontes; 62 já julgados e deixados de fora; 35 entre fontes e nunca julgados. | Teste | Medido |
| Por semente varia muito: por tópico, de 5 a 62 trios; por nota, mediana de 2, e 27 das 74 notas sem nenhum. | Teste | Medido |
| Ponte tem material: 6 de 21 pares de ramos (teste), 22 de 105 (referência). | Teste e referência | Medido |
| A maior parte das relações fica dentro da mesma fonte: 47 de 75 pares. | Teste | Medido |
| Notas sem nenhuma relação: 27% e 38%. | Teste e referência | Medido |
| Uma chamada estruturada hoje: cerca de 3 mil tokens de entrada, 5,5 s. | Teste | Medido |
| Um cartão: duas chamadas, perto de 10 s. | — | Estimado |

As tabelas completas estão no registro das passadas 2, 4 e 6.

## O experimento antes de construir

**A pergunta:** achar pistas na estrutura rende ideias melhores do que pedir ideias ao chat? E a pista sozinha, sem modelo, já faz você pensar em algo?

**Três lados,** avaliados às cegas e misturados:

| Lado | O que é |
|---|---|
| Pista nua | A frase da pista e as notas, sem modelo. Você diz se ela fez pensar em algo. |
| Cartão por pista | O modelo escreve a partir da pista. |
| Cartão da alternativa | O modelo escreve a partir da busca atual mais os vizinhos a um salto, como o chat faria. |

**Cuidados para o resultado valer:**

- **Mesmo escritor nos dois lados com modelo:** mesmo modelo, mesmo molde de pedido, mesmo formato, mesmo tamanho e mesmo limite de contexto. Os nomes dos tipos de pista não aparecem.
- **Conferência de apoio nos dois lados,** ou em nenhum.
- **Metade das sementes fixada por regra** antes de existir qualquer saída (por exemplo, tópicos com pelo menos duas fontes). A outra metade você escolhe.
- **Barra com margem, combinada antes.** Com cerca de vinte cartões de cada lado e um avaliador só, "mais cartões guardados" não basta.
- **Reavaliar dez cartões uma semana depois,** para medir a sua própria constância.
- **Relatar em separado** os pares nunca julgados e os julgados abaixo da barra.
- **Barra dura:** nenhuma citação inválida.

**O que o resultado decide:**

- Se o cartão por pista não vencer a alternativa, a parte escrita por modelo vira um pedido no chat, e a função fica com as pistas.
- Se nem a pista nua fizer pensar, a função inteira perde o sentido nesta forma. Essa barra também se combina antes.

## Fases

| Fase | O que entra |
|---|---|
| 0 | O experimento. |
| 1 | Primeira versão: destino, semente, mapa de pistas dos três tipos, "pensar eu mesmo" e "escrever por mim", ideias guardadas, memória de pistas. |
| 2 | Atalhos para o destino: aba no painel de contexto, prefixos na paleta, "ver no grafo", escolher dois nós no Grafo. Modo fechado: testar uma ideia sua contra a biblioteca. |
| 3 | Pistas novas ao importar uma fonte, com uma linha no Início. Ideias vivas: aviso quando chega material a favor ou contra uma ideia guardada. |
| 4 | Facetas por nota, Analogia, Recombinação, Operadores, Lacuna. |
| 5 | Externo de propósito: o conhecimento do modelo como tipo de pista; busca na web como projeto à parte. |

A primeira versão não depende do chat: as pistas são consultas e a redação é uma chamada só, como o Perguntar. As duas funções dividem as ferramentas de grafo quando elas existirem.

## Decisões que faltam

- [ ] Qual o tamanho mínimo da biblioteca para rodar o experimento?
- [ ] Quais as barras do experimento, e que resultado encerra a função inteira?
- [ ] Pares que o pareador julgou abaixo da barra podem aparecer como pista? A regra atual só deixa sair de lá a amostra de calibração.
- [ ] Para a regra das duas fontes, partes do mesmo livro contam como fontes diferentes? E capítulos distantes?
- [ ] Ao apagar uma fonte, o que acontece com as ideias guardadas que a citam? A ideia é conteúdo seu, mas a exclusão de fonte remove o que deriva dela.
- [ ] Uma ideia pode virar nota? Hoje o banco exige fonte de origem e trecho de evidência em toda nota.
- [ ] Uma nota que nasceu de ideia pode servir de premissa ao lado das notas de que ela nasceu?
- [ ] Como se identifica uma pista, para que uma dispensada continue dispensada depois que as notas forem reprocessadas?
- [ ] A limpeza de privacidade apaga sessões e pistas dispensadas?
- [ ] Onde entra "Ideias" no menu lateral, junto com o item do chat? O nome é esse?
- [ ] O externo de propósito inclui a web, ou só o conhecimento do modelo?
- [ ] Deve funcionar com modelo local? A redação fica mais lenta e a qualidade está por medir.
- [ ] Você quer o modo passivo, com pistas novas aparecendo no Início?
- [ ] Ideias saem para o Obsidian ou para o gateway? A proposta diz que não, por padrão.
- [ ] A semente pode ser um texto colado ou um arquivo que ainda não está na biblioteca?

## Anexo A: catálogo de lentes

"Lente" é a palavra interna para cada jeito de achar pistas. Na tela, o nome é "tipo de pista", porque o Mapa já tem visões.

| Lente | O que procura | Fase |
|---|---|---|
| Tensão | Notas ligadas por "contradiz". Uma sonda ativa, em que um decisor pergunta a pares próximos de fontes diferentes se divergem, é reforço opcional. | 1 |
| Elo que falta | A e C sem relação, com vizinhos ou entidades raras em comum. Inclui a cadeia de "estende" e "depende de" e, se você permitir, a "quase relação" (par julgado logo abaixo da barra). | 1 |
| Ponte | Dois ramos próximos da semente, pouco ligados entre si. | 1 |
| Modo fechado | O inverso: você traz a hipótese e o app procura apoio, limite, caminho e o que falta. Pode ser um modo do Perguntar. | 2 |
| Lacuna | Tópicos com poucas notas, perguntas sem resposta. Nota isolada é mais um aviso de manutenção do que uma pista. | 4 |
| Analogia | Notas de tópicos distantes com o mesmo propósito e mecanismo diferente, ou o inverso. Precisa das facetas. | 4 |
| Recombinação | Facetas de várias notas numa grade de opções. | 4 |
| Operadores | Variações de uma nota por SCAMPER ou TRIZ. | 4 |
| Externa | Um conceito ou método de fora que encaixa, marcado. | 5 |

## Anexo B: funções

| Função | O que devolve | Usa modelo? | Fase |
|---|---|---|---|
| Resolver semente | As notas, entidades e tópicos em que a semente se ancora. | Só o vetor local, se a semente for texto | 1 |
| Mapear vizinhança | O pedaço da biblioteca em volta, a até dois saltos. | Não | 1 |
| Achar tensões | Pares em contradição, com as evidências dos dois lados. | Não | 1 |
| Achar elos que faltam | Trios A, B, C sem a ligação A–C, ordenados. | Não | 1 |
| Achar pontes | Pares de ramos pouco ligados, com as notas de borda. | Não | 1 |
| Escrever ideia | Um cartão a partir de uma pista e dos itens lidos. | Sim | 1 |
| Conferir apoio | Se cada trecho citado sustenta a frase que o cita. | Sim | 1 |
| Checar novidade interna | Se a biblioteca já tem nota ou relação que diz o mesmo. | Não (busca) | 1 |
| Guardar ideia, dispensar pista | Grava a ideia com as origens; lembra a pista dispensada. | Não | 1 |
| Testar ideia | O modo fechado. | Sim | 2 |
| Extrair facetas | Propósito, mecanismo, contexto e evidência de uma nota. | Sim | 4 |
| Achar analogias, achar lacunas | Os pares e os vazios das lentes da fase 4. | Não | 4 |
| Checar fora | O que há fora da biblioteca sobre a ideia, marcado. | Sim | 5 |

O código de hoje não calcula grupos nem centralidade no grafo (busca rápida em 08/12). A Ponte da primeira versão usa os ramos da árvore de tópicos, que já são grupos.

## Anexo C: regras do repositório que a função toca

| Regra | O que ela obriga aqui |
|---|---|
| IA só pelo adaptador, com rota por tarefa. | Duas tarefas novas com rota própria: escrever ideia e conferir apoio. Entram em `rules/ai.md` na mesma mudança. |
| O modelo nunca fornece identificadores; saída validada. | O cartão cita por apelidos que o app resolve. Citar o que não foi entregue invalida o cartão. |
| Pedido grande demais é recusado antes; evidência nunca é cortada em silêncio. | Conjunto de leitura limitado por pista: duas ou três notas e um trecho de cada. |
| Filtros de escopo e exclusão antes de qualquer chamada. | O que você excluiu não vai ao modelo. |
| O que você inicia mostra a estimativa antes; o trabalho de fundo obedece aos tetos. | "Escrever por mim" mostra a estimativa na unidade da rota: chamadas e segundos na assinatura, dinheiro nas rotas com preço. |
| Um buscador único serve todas as superfícies. | Ideias entram nele como um tipo, com filtro desligado por padrão. |
| Abaixo da barra só sai a amostra de calibração. | Mostrar "quase relação" pede decisão e, se aprovada, ajuste da regra. |
| A exclusão de fonte remove o que deriva dela. | Conflita com a ideia guardada como conteúdo seu. Pede decisão. |
| Conteúdo humano é protegido. | Ideia escrita ou guardada por você é sua. "Criar relação" a partir de uma ideia passa pelo caminho normal de aceitar relação. |
| O plano descreve os destinos. | O destino novo muda a arquitetura de informação; o plano e `rules/knowledge.md` (ideia nunca é evidência) mudam junto. |
| Dependência nova passa pelo `STACK.md`. | Vale para qualquer biblioteca de análise de grafo. |

Riscos que as regras não cobrem sozinhas:

- **Instrução escondida em texto importado.** O cartão é texto simples, e o modelo não tem ferramenta de escrita. Com busca na web isso viraria canal de vazamento; é um dos motivos de a web ser projeto à parte.
- **Excesso de confiança.** Um cartão bem escrito parece verdade. Nenhuma nota de novidade ou qualidade dada por modelo aparece na tela: a pesquisa mostra que modelos julgam mal a novidade.
- **Semente sensível.** A semente vai ao modelo remoto, com a mesma escolha de privacidade do Perguntar. A pista sem modelo não envia nada.

## Anexo D: custo

Medido na biblioteca de teste, que usa a configuração Híbrida: vetores e pareador locais, texto pelo Codex, rota por assinatura que registra custo zero por chamada.

| Item | Valor | Tipo |
|---|---|---|
| Chamada de saída estruturada (mediana de 40) | 3.042 tokens de entrada, 253 de saída, 5,5 s | Medido |
| Nota atômica (mediana) | enunciado de 112 caracteres, corpo de cerca de 300 | Medido |
| Trecho (mediana) | 354 tokens | Medido |
| Achar pistas | Nenhuma chamada de texto; um vetor local se a semente for texto | Por desenho |
| Um cartão | Duas chamadas de 2 a 4 mil tokens de entrada cada, perto de 10 s; uma reescrita se a conferência falhar | Estimado |
| Facetas (fase 4) | Uma chamada por nota, só nas notas da vizinhança | Estimado |

A função roda na configuração que você já usa, sem modelo novo.

## Anexo E: o que a pesquisa mostra

Pesquisa feita em 08/12/2026, em duas rodadas. Li resumos e trechos, não os artigos inteiros; os números citados vêm deles. Não achei estudo empírico sobre biblioteca pessoal, modelo de linguagem e geração de ideias: o que existe são sistemas para a literatura científica e relatos de praticantes.

### De onde vêm ideias novas

| Princípio | O que diz | O que vira no app |
|---|---|---|
| Combinação | Boa parte da criatividade é juntar ideias conhecidas que só tinham ligação indireta (Boden; a "bissociação" de Koestler; a mistura conceitual de Fauconnier e Turner). | Toda ideia nasce de um par ou trio de itens. |
| Conhecimento público não descoberto | Se A se liga a B num lugar e B a C em outro, e ninguém ligou A a C, pode haver uma descoberta parada ali (modelo ABC de Swanson, 1986). | Elo que falta. |
| Pontes entre grupos | Quem liga grupos que não se falam tem mais ideias boas (Burt). | Ponte. |
| Base convencional, pitada de incomum | Em 17,9 milhões de artigos, os de maior impacto combinam conhecimento muito convencional com uma pequena intrusão de combinações raras (Uzzi e colegas). | Pontas sólidas, ligação inesperada. |
| Analogia por propósito e mecanismo | Separar "para que serve" de "como funciona" acha analogias entre áreas distantes (Hope e colegas). | Facetas e Analogia, fase 4. |
| Distância certa | Fontes de inspiração muito distantes não são sempre melhores; a evidência é mista (Chan, Dow e Schunn; Kang e colegas). | Distância média como padrão. |
| Surpresa | Luhmann tratava o fichário como parceiro de conversa que só informa quando surpreende. | A pista deve surpreender, não resumir. |
| Métodos estruturados | SCAMPER, TRIZ e análise morfológica. | Operadores e Recombinação, fase 4. |

### Padrões que os sistemas usam

Não achei norma formal. O que se repete, a ponto de virar convenção:

| Padrão | Quem usa | Como funciona |
|---|---|---|
| Grafo escolhe o contexto, modelo escreve | SciAgents (MIT); KG-CoI | Um caminho ou vizinhança do grafo vai como contexto. Nos testes dos próprios autores, reduz invenção no raciocínio. |
| Elo que falta | Descoberta por literatura; SemNet (Krenn e Zeilinger); Tshitoyan e colegas | Prevê quais conceitos ainda não ligados devem se ligar. |
| Comunidades e lacunas | GraphRAG (Microsoft); InfraNodus | Detecta grupos e resume cada um, ou procura grupos que poderiam se ligar e gera perguntas para a lacuna. |
| Espalhamento a partir da semente | HippoRAG | PageRank personalizado a partir dos conceitos da pergunta. |
| Recombinação de facetas | Scideator; MOOSE-Chem | Troca uma faceta por vez, ou trata a hipótese como "contexto mais inspirações". |
| Gerar, criticar, ranquear | AI co-scientist (Google); ResearchAgent | Papéis separados e torneio. O Google avisa que a nota do torneio é autoavaliação. |
| Checagem de novidade por busca | SciMON; The AI Scientist; Owl (FutureHouse) | Compara a ideia com o que já existe. |
| Pessoa no circuito | Luminate; CoQuest; IdeaSynth; SciMuse | A pessoa escolhe, corrige e avalia; ir devagar de propósito mantém o controle. |
| MCP para expor as ferramentas | InfraNodus | Outros assistentes consultam o grafo. O documento do chat já previa isso por último. |

### O que já existe

| Aplicativo | O que faz | Diferença |
|---|---|---|
| InfraNodus | Rede de palavras a partir de texto, lacunas estruturais e perguntas geradas por IA para preenchê-las. | O mais próximo. Sem notas atômicas, relações tipadas ou evidência por trecho. Os resultados são afirmações do fabricante. |
| NotebookLM (Google) | Respostas com citação, mapa mental, resumo em áudio, pesquisa na web. | Explica e resume; não propõe ideias a partir de ligações. |
| Obsidian com Smart Connections e similares | Notas semanticamente próximas, enviadas a um chat. | Acha conexões; a ideia é do usuário. |
| Recall | Grafo de palavras-chave, caminho mais curto entre dois nós, reaparição do conteúdo salvo. | Redescoberta, não geração. |
| Reor, Khoj | Notas com modelos locais, ligação por semelhança e perguntas. | Sem etapa de ideias. |
| AI co-scientist, FutureHouse, The AI Scientist, SciAgents | Hipóteses científicas sobre a literatura publicada. | Feitos para laboratórios, não para a biblioteca de uma pessoa. |

Não encontrei aplicativo que junte base pessoal curada com relações tipadas e evidência, pistas pela estrutura e origem de cada parte à vista. É conclusão da busca, não certeza: parte das fontes são páginas de fabricantes e comparativos de blog.

### Avisos

- **Parece novo, mas não se sustenta.** Ideias de modelo foram julgadas mais novas que as de especialistas; depois de executadas por 43 especialistas, a vantagem sumiu ou se inverteu (Si, Hashimoto e Yang).
- **Pouca variedade.** Conjuntos de ideias de modelo são menos diversos que os de grupos de pessoas (Meincke, Mollick e Terwiesch), e com ajuda de IA os textos ficam mais parecidos entre si (Doshi e Hauser).
- **Modelo julga mal a novidade.** Num estudo de 2026, a concordância entre pessoa e modelo caiu até 22%; em Si e colegas, o melhor avaliador automático acertou 53,3%, abaixo da concordância entre revisores (56,1%).
- **Avaliar é difícil até na área que inventou o método.** Replicação tem poucos casos; corte no tempo tem muitos e ruidosos.
- **Quando o modelo escreve, a pessoa deixa de reformular,** que era o centro do método do fichário. Crítica de praticantes, e o motivo de "pensar eu mesmo" vir antes.

### Fontes

Teoria e evidência:

- Boden, "Computer Models of Creativity": <https://ojs.aaai.org/index.php/aimagazine/article/view/2254>
- Mistura conceitual e bissociação: <https://en.wikipedia.org/wiki/Conceptual_blending>
- Descoberta por literatura: <https://arxiv.org/pdf/2506.12385>, <https://peerj.com/articles/cs-235>, <https://pmc.ncbi.nlm.nih.gov/articles/PMC5771422>
- Burt, "Structural Holes and Good Ideas": <https://www.journals.uchicago.edu/doi/10.1086/421787>
- Uzzi e colegas: <https://www.kellogg.northwestern.edu/faculty/uzzi/htm/papers/Science-2013-Uzzi-468-72.pdf>
- Hope e colegas: <https://arxiv.org/pdf/1706.05585>
- Kang e colegas: <https://arxiv.org/abs/2205.15476>
- Chan, Dow e Schunn: <https://joelchan.github.io/files/2014-desstudies-nearfar-in-press.pdf>
- Luhmann: <https://zettelkasten.de/communications-with-zettelkastens/>
- SCAMPER: <https://ixdf.org/literature/topics/SCAMPER>
- TRIZ (guia da OMPI): <https://www.wipo.int/export/sites/www/tisc/en/docs/tisc-toolkit-triz-description.pdf>
- Serendipidade em recomendação: <https://par.nsf.gov/servlets/purl/10467126>, <https://link.springer.com/article/10.1007/s13042-017-0762-9>

Sistemas e padrões:

- SciAgents: <https://arxiv.org/abs/2409.05556>
- KG-CoI: <https://arxiv.org/pdf/2411.02382>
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
- Levantamentos de 2025: <https://arxiv.org/pdf/2504.05496>, <https://arxiv.org/pdf/2505.21935>, <https://arxiv.org/pdf/2511.07448v2>, <https://arxiv.org/abs/2505.04651v1>

Avaliação e avisos:

- Si, Yang e Hashimoto: <https://arxiv.org/pdf/2409.04109>
- Si, Hashimoto e Yang, "The Ideation-Execution Gap": <https://arxiv.org/pdf/2506.20803>
- Meincke, Mollick e Terwiesch: <https://arxiv.org/pdf/2402.01727>
- Doshi e Hauser: <https://pmc.ncbi.nlm.nih.gov/articles/PMC11244532>
- Modelo como juiz de novidade: <https://arxiv.org/pdf/2606.12071>, <https://arxiv.org/pdf/2603.10303>
- Avaliação na descoberta por literatura: <https://www.ncbi.nlm.nih.gov/pmc/articles/PMC9945845/>, <https://academic.oup.com/jamia/article/22/5/987/929275>, <https://bmcbioinformatics.biomedcentral.com/counter/pdf/10.1186/s12859-024-05881-9.pdf>
- LiveIdeaBench: <https://arxiv.org/pdf/2412.17596>
- Relatos de praticantes: <https://extendedbrain.substack.com/p/the-wiki-that-writes-itself>, <https://courtneyr.dev/2026/04/15/llm-wiki-ai-second-brain-obsidian/>, <http://forum.zettelkasten.de/discussion/3564/planning-for-serendipity>

Aplicativos:

- InfraNodus: <https://infranodus.com/use-case/ai-research-assistant>, <https://infranodus.com/docs/text-network-analysis>
- NotebookLM: <https://9to5google.com/2025/03/27/notebooklm-mind-map/>, <https://techcrunch.com/2025/11/13/googles-notebooklm-adds-deep-research-tool-support-for-more-file-types>
- Smart Connections: <https://www.github.com/brianpetro/obsidian-smart-connections>
- Recall: <https://chromewebstore.google.com/detail/ldbooahljamnocpaahaidnmlgfklbben>
- Reor: <https://github.com/reorproject/reor>
- Khoj: <https://github.com/khoj-ai/khoj>
