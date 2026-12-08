# Ideias emergentes: registro das passadas

· 2026-12-08 · Marcos

Registro de trabalho das passadas feitas sobre a proposta [ideias-emergentes-proposta.md](ideias-emergentes-proposta.md). Cada passada olha a proposta por um ângulo e termina com o que muda nela. A última critica o conjunto e reescreve a proposta. Nada aqui está implementado.

| Passada | Ângulo | Situação |
|---|---|---|
| 1 | A proposta sob as próprias lentes | Feita |
| 2 | Dados reais e o banco | Feita |
| 3 | Uso e interface | Feita |
| 4 | Risco, privacidade, regras e custo | Feita |
| 5 | Avaliação e evidência de fora | Feita |
| 6 | Crítica e proposta final | Feita |

## Passada 1: a proposta sob as próprias lentes

Apliquei à proposta as lentes que ela mesma descreve: Tensão, Lacuna, Operadores (inverter e eliminar), Analogia e Ponte.

### Tensão: onde a proposta se contradiz

- **Surpreender contra ancorar no convencional.** A proposta pede surpresa e, ao mesmo tempo, base sólida e distância média. As duas valem se a surpresa estiver na ligação e a solidez nas pontas: notas bem apoiadas, unidas por uma ligação rara. Vira regra de ordenação.
- **Poucas e boas contra variedade por lente.** Nove lentes não cabem em cinco a sete cartões. Como achar encaixes não custa modelo, a saída é mostrar primeiro o mapa do que cada lente achou e deixar você escolher o que desenvolver.
- **Ideia nunca vira evidência contra virar nota sua.** Uma ideia promovida a nota entra no pareamento e pode virar premissa de outra ideia. A nota promovida precisa guardar a marca "nasceu de uma ideia", e um cartão que a use como premissa tem de dizer isso.
- **Encaixe sem modelo contra relações decididas por modelo.** A estrutura em que os encaixes se apoiam é, em parte, decisão automática. Um encaixe sobre relação que você manteve vale mais que um sobre relação só sugerida, e o cartão mostra qual é qual.
- **Depois do chat contra sessão mínima sem nada novo.** A sessão mínima não precisa do ciclo de ferramentas do chat: os encaixes são consultas e a redação é uma chamada só, como o Perguntar. Errei ao dizer que a função não começa sem o chat. Ela só divide com ele as ferramentas de grafo, quando existirem.

### Lacuna: o que a proposta não tem

- **Modo fechado.** A proposta só gera ideias. Falta o caminho inverso, que a pesquisa de literatura chama de descoberta fechada: você traz a sua hipótese e o app procura o que a apoia, o que a contradiz, o caminho entre os conceitos e o que falta para sustentá-la. Tem menos risco de ideia genérica, porque a ideia é sua.
- **Tempo.** Nenhuma lente olha o que mudou. Uma fonte recém-importada que liga dois assuntos antigos é o momento natural de uma ideia, e casa com o Jardineiro, que reage a eventos e não a calendário.
- **Ideias vivas.** Uma ideia guardada deveria ser acompanhada: quando chega material que a apoia ou contradiz, o app avisa. A ideia é o alvo da evidência, nunca a evidência.
- **Tipo de saída.** A proposta confunde a lente com o que sai dela. O que sai pode ser hipótese, pergunta, tese para um texto, projeto ou analogia, e você pode pedir um tipo.
- **Sem semente.** Falta a visão do conjunto: os maiores encaixes da biblioteca inteira, como um mapa de oportunidades. Fica para depois, mas sai quase de graça se os encaixes forem calculados em segundo plano.
- **O que evitar.** A semente não tem como dizer "isto eu já sei" ou "não me traga aquilo".

### Operadores: inverter e eliminar

- **Inverter a direção** dá o modo fechado, acima.
- **Eliminar o modelo** dá a versão mais barata e mais honesta: o app mostra o encaixe como provocação ("estas duas notas se contradizem", "estes dois ramos não se falam") e quem escreve a ideia é você. Custo zero, nada inventado, funciona sem rede. É o fichário de Luhmann surpreendendo por ligações. A redação pelo modelo passa a ser um botão, não o centro.

### Analogia: o que outros domínios sugerem

- **Sistemas de recomendação:** a boa surpresa é relevância vezes inesperado, e todo sistema precisa de um controle entre explorar e aproveitar. É o controle de distância da proposta.
- **Funil de descoberta de fármacos:** mostrar a perda em cada etapa. "240 encaixes, 12 passaram na crítica, 6 mostrados" dá mais confiança que seis cartões sem contexto.
- **Repetição espaçada:** uma ideia guardada volta à sua frente com o tempo, junto com o que mudou desde então.

### Ponte: ligações com o resto do app

- **Com o Grafo e o Atlas:** o cartão ganha "ver no grafo", que destaca os dois grupos e a ligação que falta. No sentido inverso, selecionar dois nós no grafo e perguntar o que os liga abre uma sessão.
- **Com as relações:** aceitar uma ideia do tipo Elo que falta pode oferecer "criar a relação entre A e C" como ato seu. Descartar a ideia não grava veredito nenhum sobre a relação.
- **Com a importação:** um cartão de Lacuna diz o que valeria ler; quando a fonte entra, o cartão é reavaliado.
- **Com o Perguntar:** uma resposta pode oferecer "gerar ideias a partir daqui".

### O que muda na proposta

1. Entra o **modo fechado**: testar uma ideia sua contra a biblioteca.
2. A sessão passa a ter dois tempos: **mapa de encaixes**, grátis e imediato, e depois o desenvolvimento do que você escolher.
3. A camada de base é a **provocação sem modelo**; a redação pelo modelo é opcional.
4. Cai a dependência do chat para começar.
5. A força das premissas segue o estado da relação (mantida por você, aplicada, sugerida), e a surpresa fica na ligação.
6. Entram o **gatilho por importação** e as **ideias vivas**.
7. A nota promovida guarda a origem.
8. O tipo de saída se separa da lente, e a semente aceita o que evitar.
9. O cartão ganha "ver no grafo" e "criar relação".

## Passada 2: dados reais e o banco

Medi quantos encaixes cada lente acharia hoje, em duas bibliotecas: a sua de teste (`~/Memora-teste`) e a de referência (perfil `env-g-m2b`, de uma versão anterior do banco). Foram só contagens, em cópias temporárias dos bancos, já apagadas; o seu banco não foi aberto nem alterado. As duas são pequenas, então os números mostram proporções, não o comportamento em escala.

| Medida | Teste | Referência |
|---|---|---|
| Fontes e notas atuais | 7 fontes, 74 notas | 10 fontes (30 com as partes), 160 notas |
| Relações entre notas | 80 | 108 |
| Relações aceitas por alguém | 2 de 80 | 0 de 108 |
| Tipos | estende 49, apoia 19, mesma ideia 6, exemplo 3, esclarece 2, depende 1 | estende 67, apoia 23, similar 11, esclarece 6, contrasta 1 |
| Contradições | 0 | 0 |
| Relações entre fontes diferentes | 28 de 75 pares | 27 de 108 |
| Relações entre tópicos diferentes | 18 de 75 | 34 de 108 |
| Notas sem nenhuma relação | 20 de 74 | 60 de 160 |
| Elo que falta: trios abertos | 113 (62 entre fontes; 23 com dois ou mais vizinhos em comum) | 147 (51; 21) |
| Pares entre fontes com duas ou mais entidades em comum, sem relação | 9 | 56 |
| Entidades que ligam duas ou mais fontes | 9 de 239 | 11 de 413 |
| Ponte: pares de tópicos com duas ou mais entidades em comum e no máximo uma relação | 6 de 21 | 22 de 105 |
| Cadeia: dois passos de "estende" ou "depende de", sem ligação direta | 50 | 57 |
| Lacuna: entidades citadas em três ou mais trechos, sem nota | 2 de 28 | 2 de 62 |
| Pares que o pareador já julgou | 583 julgados, 75 mostrados | não medi |

### O que os números dizem

- **A lente Tensão não achou nada nestas duas bibliotecas.** Nenhuma contradição registrada. Com 74 e 160 notas, a medição não separa "contradições são raras" de "as bibliotecas ainda são pequenas demais para tê-las".
- **Quase nada foi aceito.** Na de teste, 78 de 80 relações estão pendentes e todas na faixa "sugerir". Ordenar premissas por "mantida por você" não separa nada hoje; a estrutura de trabalho é a sugerida.
- **Material não falta para Elo que falta; falta ordenar.** Com 74 notas já são 113 candidatos. Isso cresce depressa com a biblioteca, que é o problema conhecido do modelo ABC.
- **Poucas entidades ligam fontes, e essas poucas geram centenas de pares.** Nove entidades respondem por 231 pares entre fontes com uma entidade em comum; exigindo duas, sobram 9. Sem peso por raridade, a lente só devolve os assuntos gerais.
- **A maior parte das relações fica dentro da mesma fonte e do mesmo tópico.** Ligar duas notas do mesmo livro é repetir o autor. A ideia emergente tem de vir de fontes diferentes.
- **Lacuna por entidade quase não existe.** Quase toda entidade citada várias vezes já tem nota. O sinal que existe é outro: um quarto a um terço das notas não tem relação nenhuma.
- **O pareador já julgou muito mais do que mostra.** Há 583 pares com nota guardada e só 75 viraram relação. Dos 113 trios abertos, 62 têm o par A–C já julgado e deixado de fora. Esses pares logo abaixo da barra são um sinal pronto de "quase relacionado", sem custo novo.
- **Direção existe.** 74 das 80 relações têm direção dada pelo tipador, então Cadeia é viável.
- **As relações entre entidades têm predicado livre.** Na de teste, o predicado mais comum ("associado a") aparece 15 vezes em 342 relações, e o resto é uma cauda longa. Servem como coocorrência, não como vocabulário para lentes.

### O que muda na proposta

1. **Tensão fica.** Decisão sua, em 08/12: ela não aparece porque as bibliotecas ainda são muito pequenas, e não vale retirá-la. Eu tinha proposto tirá-la das lentes grátis; estava tirando conclusão demais de duas bibliotecas pequenas. Ela custa uma consulta e mostra zero quando não há contradição. A sonda ativa (um decisor perguntando a pares próximos de fontes diferentes se divergem) fica como reforço opcional, para depois.
2. **A primeira versão usa Tensão, Elo que falta, Ponte e Cadeia.** As três últimas já têm material medido.
3. **Regra nova:** as premissas de uma ideia vêm de pelo menos duas fontes diferentes.
4. **Ordenação explícita:** dois ou mais vizinhos em comum, raridade da entidade, nota do pareador logo abaixo da barra, semelhança média.
5. **Dois sinais novos:** "quase relação" (pares julgados e deixados de fora por pouco) e "nota isolada", que substitui a Lacuna por entidade.
6. **A força da premissa passa a ser a probabilidade do decisor;** o estado (aceita, pendente) vira só rótulo.
7. **Medir de novo** quando a sua biblioteca crescer; estas contagens viram o primeiro ponto da série.

## Passada 3: uso e interface

Olhei a proposta pelo lado de quem usa: em que situação você abriria isso, o que aparece na tela, onde fica no app de hoje e o que faz você voltar. Conferi os nomes reais da interface (destinos, abas do painel de contexto, prefixos da paleta, visões do Mapa).

### Em que situação se usa

| Situação | O que você quer | O que a função entrega |
|---|---|---|
| "Vou escrever sobre X" | Um ângulo que não seja o óbvio. | Teses e o esqueleto do argumento, com as notas de cada passo. |
| "Estou estudando X" | Saber o que ainda não liguei. | Perguntas e elos que faltam; o que valeria ler. |
| "Tenho um palpite" | Saber se a biblioteca sustenta. | Modo fechado: apoio, limite, caminho e o que falta. |
| "Acabei de importar uma fonte" | Saber o que ela muda. | As pistas que a fonte nova criou com o que já estava lá. |
| "Quero ser surpreendido" | Passear. | As pistas mais fortes da biblioteca inteira, sem semente. |

### Duas palavras, dois níveis

Proponho separar na tela o que o app acha do que alguém escreve:

- **Pista:** o encaixe que o app encontrou por cálculo, dito em uma frase de modelo fixo, sem IA. Exemplo de forma: "A e C não têm ligação, mas as duas se ligam a B".
- **Ideia:** o que você, ou o modelo a seu pedido, escreve a partir de uma pista.

Assim fica claro, só pelo nome, o que é fato da biblioteca e o que é salto.

### Onde mora, no app de hoje

Decisão sua, em 08/12: a função tem um destino próprio no menu lateral. Eu tinha proposto começar sem ele; fica como você decidiu, e os outros pontos de entrada levam a ele:

- **Destino "Ideias" no menu lateral:** as sessões, o mapa de pistas e as ideias guardadas.
- **Aba "Ideias" no painel de contexto,** ao lado de Perguntar, Conexões, Evidência, Grafo, Histórico e Menções. Mostra as pistas em volta do objeto aberto (nota, tópico, entidade ou fonte). É o "a partir daqui", e é grátis.
- **Prefixos na paleta,** ao lado de "perguntar": "idear" abre uma sessão com a semente digitada, "testar" abre o modo fechado.
- **Ideias guardadas como objetos,** com página própria e trilha de caminho, como as notas, listadas no destino Ideias.
- **Depois:** no Mapa, visão Grafo, escolher dois nós e pedir o que os liga, e um botão para destacar os elos que faltam. No Início, uma linha no resumo, ao lado da do Jardineiro: "a fonte de ontem criou 3 pistas".
- **Não na Caixa de entrada.** Ela conta "decisões que esperam por você". Ideia não é decisão, e misturar as duas dilui a caixa. O modo passivo vai para o Início.

O chat também terá uma posição nova no menu, então o menu lateral ganha dois itens. A ordem e os ícones ficam para o desenho.

### Uma sessão, tela a tela

1. **Semente.** Um campo, e três escolhas com padrão: o tipo de saída (hipótese, pergunta, tese, projeto), a distância (de perto a longe) e o uso de fora (só biblioteca, mais o modelo, mais a web).
2. **Mapa de pistas, na hora.** Agrupadas por lente, com a contagem: "Elos que faltam 12 · Pontes 3 · Cadeias 5 · Quase relações 8". Cada linha mostra os itens pelo título, o intermediário, as fontes de cada lado e a força. Passar o cursor mostra a nota.
3. **Por pista, quatro ações:** "pensar eu mesmo" (abre uma ideia em branco com as premissas já anexadas), "escrever por mim" (chama o modelo, com a estimativa de custo antes), "ver no grafo" e "não interessa".
4. **Cartões chegando um a um,** sem tela de espera. Cada cartão traz o funil: quantas pistas havia, quantas passaram na crítica.
5. **Depois do cartão:** guardar, testar (roda o modo fechado sobre a própria ideia), desenvolver no chat, virar nota.

### Os quatro estados

- **Vazio que ensina.** Em biblioteca pequena ou de assunto estreito, o vazio vai ser comum (a passada 2 mostrou que muita coisa vem de uma fonte só). A tela diz por quê: "as notas sobre isso vêm de uma única fonte", "achei as notas, mas nenhuma se liga a outro assunto". E sugere o que importar.
- **Carregando.** As pistas aparecem de imediato; só os cartões escritos demoram.
- **Erro.** Se o modelo falha ou está desligado, as pistas continuam úteis: a função degrada para o nível sem IA.
- **Pronto.**

### O que faz voltar, e o que cansa

- **Volta:** a importação que cria pistas novas, e a ideia guardada que ganhou apoio ou contestação.
- **Cansa:** ver as mesmas pistas a cada sessão. O app precisa lembrar o que já mostrou e o que você dispensou. Uma pista dispensada não volta; uma já vista só volta se algo nela mudou.
- **Sem insistência:** nada de lembrete diário.

### O que muda na proposta

1. Entram os nomes **pista** e **ideia**, com a pista sempre em frase fixa, sem modelo.
2. A função tem **destino próprio no menu lateral** (decisão sua). A aba Ideias do painel de contexto e os prefixos da paleta são atalhos para ele.
3. O modo passivo vai para o **Início**, não para a Caixa de entrada.
4. O **vazio que ensina** vira requisito, porque vai ser o estado mais comum no começo.
5. O app guarda **memória de pistas** já vistas e dispensadas.
6. "Escrever por mim" mostra a **estimativa de custo** antes.
7. O cartão ganha a ação **testar**, que liga o modo aberto ao fechado.

## Passada 4: risco, privacidade, regras e custo

Li as regras de IA, de segurança e privacidade e de conhecimento do repositório contra a proposta, e medi o tamanho real das chamadas de IA na sua biblioteca de teste (de novo em cópia temporária, já apagada).

### O que as regras do repositório já impõem

| Regra | O que ela obriga nesta função |
|---|---|
| IA só pelo adaptador, com rota por tarefa; modelo indisponível falha à vista. | Duas tarefas novas com rota própria: escrever ideia e criticar ideia. Sem troca silenciosa de modelo. |
| Saída estruturada e validada; o modelo nunca fornece identificadores. | O cartão cita premissas por apelidos que o app resolve. Citar algo que não foi entregue invalida o cartão, como no Perguntar. |
| Pedido grande demais é recusado antes de sair; evidência nunca é cortada em silêncio. | Cada pista tem um conjunto de leitura limitado por desenho: duas ou três notas e um trecho de cada. |
| Filtros de escopo e de exclusão valem antes de qualquer chamada. | O que você excluiu não entra no que vai ao modelo. |
| O que você inicia fica fora do teto e mostra a estimativa antes; o que roda em segundo plano obedece aos tetos; com o Jardineiro desligado não há trabalho generativo de fundo. | "Escrever por mim" é trabalho seu, com estimativa. O modo passivo é de fundo, sob teto. O cálculo de pistas não usa modelo e pode rodar em qualquer modo. |
| Toda chamada fica registrada com modelo, parâmetros, uso e fontes. | A sessão mostra o que gastou. |
| Conteúdo humano é protegido; mudança automática tem desfazer. | Ideia que você escreve ou guarda é conteúdo seu. "Criar relação" passa pelo caminho normal de aceitar relação. |
| Texto de fonte é dado não confiável; os prompts moram no catálogo. | Os dois prompts novos entram no catálogo, e os trechos vão como dado, nunca como instrução. |
| Dependência nova passa pelo `STACK.md` e pela checagem de licença. | Vale para qualquer biblioteca de análise de grafo. |

### Riscos e respostas

| Risco | Como aparece | Resposta |
|---|---|---|
| Premissa inventada | O cartão diz que a nota afirma algo que ela não afirma. | O app valida cada citação e a crítica confere o apoio. Sem apoio, o cartão não aparece. |
| A biblioteca confirmar a si mesma | Ideias viram premissa de novas ideias. | Ideia tem vetor próprio, fica fora da busca do Perguntar e do pareamento, e a nota promovida guarda a origem. |
| Instrução escondida em texto importado | Um trecho de página da web tenta dirigir o modelo. Com busca na web, isso vira canal de vazamento: a consulta pode carregar conteúdo da biblioteca para fora. | O cartão é texto simples. O modelo não tem ferramenta de escrita. Se houver web, a consulta é montada pelo app com nomes de entidades e títulos, e mostrada antes de sair. |
| Semente sensível | A semente é pensamento seu e vai ao modelo remoto. | Mesma escolha de privacidade do Perguntar. O nível sem modelo não envia nada. |
| Web é superfície nova | Pelo que as regras descrevem, a rede hoje serve a metadados, prévias de página e integrações. Busca na web seria um adaptador novo. | Tratar como projeto à parte, com lista de endereços permitidos, aviso do que é enviado e opção de desligar. |
| Premissa que muda ou some | A nota é editada ou a fonte é apagada depois de a ideia ser guardada. | A ideia marca "uma premissa mudou". A ideia cita por referência e não copia trechos para dentro dela, para que apagar uma fonte apague mesmo o texto. |
| Custo que cresce com a biblioteca | Os trios abertos crescem depressa. | Limitar o cálculo à vizinhança da semente e pré-calcular por evento, em segundo plano. |
| Excesso de confiança | Um cartão bem escrito parece verdade. | As três origens, o funil e nenhuma nota de qualidade inventada pelo modelo. |
| Saída para fora do app | Ideias indo para o cofre do Obsidian ou para clientes do gateway. | Não saem por padrão. |

### Custo medido

Na sua biblioteca de teste a configuração é a Híbrida: vetores e pareador locais, texto pelo Codex (`gpt-6-luna`), que é rota por assinatura e registra custo zero por chamada.

| Medida | Valor |
|---|---|
| Chamada de saída estruturada hoje (mediana de 40) | 3.042 tokens de entrada, 253 de saída, 5,5 s |
| Nota atômica (mediana) | enunciado de 112 caracteres, corpo de cerca de 300 |
| Trecho (mediana) | 354 tokens |

A partir disso, a minha estimativa, não medida:

- **Pistas:** nenhuma chamada.
- **Um cartão:** cerca de 2 mil tokens de entrada (instruções, três notas, três trechos) e 300 de saída para escrever, mais uma crítica de tamanho parecido. Duas chamadas, perto de 10 segundos.
- **Sessão de seis cartões:** cerca de 12 chamadas, um minuto se forem em fila, uns 30 mil tokens.
- **Facetas:** uma chamada por nota. Para 74 notas, uns sete minutos em fila; por isso só sob demanda, nas notas da vizinhança.
- **Modelo local:** as regras permitem uma chamada por vez na máquina, então a sessão fica mais lenta, e a qualidade da redação está por medir.

A função roda na configuração Híbrida que você já usa, sem modelo novo.

### O que muda na proposta

1. **A web sai do desenho inicial.** "Externo", no começo, é o conhecimento do próprio modelo, marcado. Busca na web vira projeto à parte.
2. **O cartão cita por referência,** não copia trechos, e ganha o estado "uma premissa mudou".
3. **Ideias têm vetor próprio** e ficam fora da busca e do pareamento.
4. **Conjunto de leitura limitado por pista.**
5. **A estimativa é em chamadas e segundos,** porque a rota por assinatura não tem preço por token.
6. **O pré-cálculo de pistas** é trabalho sem modelo, em segundo plano, disparado por evento.
7. **Ao apagar uma fonte,** a confirmação diz quantas ideias a citam. O que fazer com elas fica como pergunta para você.
8. **Ideias não vão para o Obsidian nem para o gateway** por padrão.

## Passada 5: avaliação e evidência de fora

Duas perguntas: como saber se a função presta, e o que a pesquisa de fora diz sobre avaliar ideias geradas. Fiz mais oito buscas; li resumos e trechos, não os artigos inteiros.

### O que a pesquisa diz sobre avaliar

| Achado | Consequência para nós |
|---|---|
| A descoberta por literatura avalia por replicação (dar ao sistema só o que existia antes de uma descoberta conhecida e ver se ele a encontra) e por corte no tempo (o que apareceu depois do corte vale como gabarito). A replicação tem poucos casos; o corte no tempo tem muitos e ruidosos. Artigos de 2023 e 2024 dizem que a avaliação da área ainda é insuficiente. | O teste de "reencontro" serve para pegar regressão e afinar a ordenação. Não prova que uma ideia é boa. |
| Modelo como juiz de novidade não é confiável. Num estudo de 2026, a concordância entre especialistas foi de 60%, entre modelos de 52%, e entre pessoa e modelo caiu até 22%. No estudo de Si e colegas, o melhor avaliador automático acertou 53,3%, abaixo da concordância entre revisores humanos (56,1%). | Nenhuma nota de novidade ou de qualidade dada por modelo aparece na tela nem decide o que mostrar. O crítico só confere o que é verificável: se as premissas dizem o que o cartão afirma. |
| Nem especialistas concordam muito entre si sobre o que é novo. | Numa ferramenta pessoal, o único juiz que importa é você. |
| Em sistemas de recomendação não há definição única de serendipidade; as partes mais citadas são relevância, novidade e inesperado, e a medida comum multiplica inesperado por relevância. | A ordenação das pistas ganha esse nome e essa forma: força da ligação vezes o quanto ela é inesperada. |
| Ancorar a geração num grafo de conhecimento reduz invenção nas cadeias de raciocínio (KG-CoI, pela avaliação dos próprios autores). Levantamentos de 2025 repetem dois pontos: recuperação pura tende a repetir o que já se sabe, e pessoa com modelo rende mais que cada um sozinho. | Reforça "estrutura antes do modelo" e o desenho de cocriação. |
| Não achei estudo empírico sobre biblioteca pessoal, modelo de linguagem e geração de ideias. O que existe são relatos de praticantes (o padrão que chamam de "LLM Wiki", em que o modelo mantém um fichário) e uma crítica que aparece neles: quando o modelo escreve, a pessoa perde o trabalho de reformular, que era o centro do método. | Não há prova de fora de que isto funciona em escala pessoal. A proposta precisa do próprio teste. E "pensar eu mesmo" ganha peso sobre "escrever por mim". |

### Padrões, não normas

Você perguntou se há padrões sendo adotados. Não achei norma formal. O que se repete nos sistemas, a ponto de virar convenção:

- **Grafo mais modelo:** o grafo escolhe o contexto e o modelo escreve.
- **Ciclo gerar, criticar, ranquear,** com papéis separados.
- **Checagem de novidade por busca,** contra o que já existe.
- **Pessoa no circuito,** escolhendo e corrigindo.
- **Avaliação por pessoas,** com critérios como originalidade, viabilidade e clareza (os do LiveIdeaBench, por exemplo).
- **MCP para expor as ferramentas** a outros assistentes; o InfraNodus já oferece um servidor assim, e o documento do chat já previa isso por último.

### Como saber se a função presta

Três camadas, da mais barata para a mais cara:

1. **Reencontro, sem modelo e automático.** Esconder uma relação conhecida e ver se a lente a devolve entre as primeiras pistas; ou reconstruir a biblioteca como estava antes de uma fonte entrar e ver quais pistas a fonte confirmou. Na biblioteca de referência vira teste fixo, repetível, como os que o projeto já tem. Mede a ordenação, não o valor.
2. **Os seus vereditos.** Por lente: quantas pistas você abriu, dispensou ou desenvolveu; quantos cartões guardou; quantas vezes escreveu a ideia você mesmo. Com um usuário só, isso se lê como tendência, não como estatística.
3. **Comparação cega.** Para a mesma semente, cartões do desenho proposto misturados com cartões da alternativa simples (o modelo com a busca atual, como o chat responderia a "me dê ideias sobre X"). Você avalia sem saber qual é qual: interesse, novidade para você, apoio nas notas.

A terceira responde à pergunta que decide o projeto: achar os encaixes na estrutura rende ideias melhores do que simplesmente pedir ideias ao chat? Se não render, a parte escrita por modelo se reduz a um pedido no chat, e o que sobra de próprio são as pistas.

### Um experimento antes de construir

Dá para responder a essa pergunta sem interface: um roteiro que calcula as pistas direto no banco, escreve os cartões com uma chamada cada e gera os cartões da alternativa simples, tudo numa página para você avaliar às cegas. Uns vinte cartões de cada lado, sobre sementes que você escolher. É o formato dos estudos de viabilidade que o projeto já fez em outras fases.

Barras a combinar antes de rodar, para o resultado não ser lido com boa vontade: nenhuma citação inválida, e o desenho proposto com mais cartões guardados que a alternativa.

### O que muda na proposta

1. Entra a seção **"Como saber se presta"**, com as três camadas.
2. A ordem de construção começa pelo **experimento de comparação cega**, antes de qualquer tela.
3. **O crítico confere apoio, não qualidade.** Nenhuma nota de novidade dada por modelo aparece.
4. **"Pensar eu mesmo" vem antes de "escrever por mim"** na tela e na ordem de construção.
5. A ordenação tem nome: **inesperado vezes relevância**.
6. A proposta diz com clareza que **não há prova de fora em escala pessoal**.

### Fontes desta passada

- Avaliação na descoberta por literatura: <https://www.ncbi.nlm.nih.gov/pmc/articles/PMC9945845/>, <https://academic.oup.com/jamia/article/22/5/987/929275>, <https://bmcbioinformatics.biomedcentral.com/counter/pdf/10.1186/s12859-024-05881-9.pdf>
- Modelo como juiz de novidade: <https://arxiv.org/pdf/2606.12071>, <https://arxiv.org/pdf/2603.10303>, <https://arxiv.org/pdf/2409.04109>
- Serendipidade em recomendação: <https://par.nsf.gov/servlets/purl/10467126>, <https://link.springer.com/article/10.1007/s13042-017-0762-9>
- KG-CoI: <https://arxiv.org/pdf/2411.02382>
- Levantamentos de 2025: <https://arxiv.org/pdf/2504.05496>, <https://arxiv.org/pdf/2505.21935>, <https://arxiv.org/pdf/2511.07448v2>, <https://arxiv.org/abs/2505.04651v1>
- LiveIdeaBench: <https://arxiv.org/pdf/2412.17596>
- InfraNodus, o método: <https://infranodus.com/docs/text-network-analysis>
- Relatos de praticantes: <https://extendedbrain.substack.com/p/the-wiki-that-writes-itself>, <https://courtneyr.dev/2026/04/15/llm-wiki-ai-second-brain-obsidian/>, <http://forum.zettelkasten.de/discussion/3564/planning-for-serendipity>

## Passada 6: crítica e proposta final

Entreguei a proposta e este registro a um leitor independente, que não participou das passadas, com as suas quatro decisões dadas como fixas. Conferi no banco as dúvidas que ele levantou sobre os números (cópia temporária, já apagada) e reescrevi a proposta.

### O que a crítica achou e eu aceitei

- **A objeção mais forte à tese sai da própria medição.** A estrutura em que o cálculo se apoia já é saída de modelo (78 de 80 relações são sugestões não revisadas), e mais da metade dos elos que faltam são pares que o pareador já leu e deixou de fora. O valor da ideia vem então do salto do modelo, que é onde nascem as ideias genéricas. Nenhuma passada respondia a isso. A proposta final diz isso na seção da tese e manda o experimento relatar os dois grupos em separado.
- **A fronteira entre "inferência" e "externo" não se sustenta.** Mesmo no modo "só biblioteca", o salto usa o que o modelo sabe, e um modelo não rotula bem o próprio conhecimento. Troquei as três origens por duas marcas aplicadas pelo app: "da biblioteca", só para frase ligada a um trecho citado e conferido, e "fora da biblioteca" para todo o resto.
- **A força da premissa estava dita de três jeitos.** Vale a regra do repositório: o veredito humano vem primeiro. Ficou em degraus (mantida por você, aplicada, sugerida) e, dentro de cada degrau, a faixa.
- **A estimativa de custo estava baixa.** Uma sessão que escreve e depois filtra gasta chamadas com os cartões descartados. Na proposta final só se escreve a pista que você escolhe: duas chamadas por cartão, mais uma reescrita se a conferência falhar. A estimativa aparece na unidade da rota: chamadas e segundos na assinatura, dinheiro nas rotas com preço.
- **O experimento tinha vieses.** O formato denunciava o lado, o crítico rodava num lado só, a alternativa simples era fraca demais, as sementes podiam ser escolhidas a dedo, a barra não tinha margem e a camada de base (pista sem modelo) nem era testada. Tudo corrigido na proposta final.
- **Regras do repositório que as passadas pularam:** mostrar pares abaixo da barra esbarra na regra que só deixa sair a amostra de calibração; a ideia guardada é conteúdo seu, mas a exclusão de fonte remove artefatos derivados; a busca de ideias tem de usar o buscador único; o destino novo muda a arquitetura de informação descrita no plano.
- **Vocabulário.** "Encaixe", "provocação" e "pista" eram a mesma coisa. Ficam pista e ideia; "cartão" é só como a ideia aparece; "lente" fica como palavra interna, porque o Mapa já usa visões.
- **Cortes para a primeira versão:** três tipos de pista (Tensão, Elo que falta com cadeia dentro, Ponte), o destino e nada mais. Atalhos, modo fechado, facetas, analogia, recombinação, operadores, web, aprendizado e ideias vivas ficam para fases seguintes.

### O que conferi no banco

| Dúvida | Resultado |
|---|---|
| O "62" aparece duas vezes: é o mesmo conjunto? | Não. São 62 trios entre fontes e 62 já julgados, com 27 em comum. Entre fontes e nunca julgados: 35. |
| 75 pares, mas 80 relações | 5 das 80 linhas tocam notas já substituídas; nenhuma foi rejeitada. |
| As contagens são da biblioteca inteira, não por semente | Por tópico como semente: de 5 a 62 trios, e de 1 a 21 entre fontes e nunca julgados. Por nota: mediana de 2, e 27 das 74 notas não têm nenhum. |
| Existe nota sem fonte, para "virar nota"? | O banco exige fonte de origem e trecho de evidência em toda nota. Promover uma ideia a nota pede decisão. |

### Correções a passadas anteriores

- **Passada 2:** notas sem relação são 27% e 38%, não "um quarto a um terço". As 50 cadeias estão dentro dos 113 elos que faltam, não ao lado. A contagem de Lacuna mediu "entidade sem nenhuma nota ligada", não "sem nota sobre ela". A biblioteca de referência tem 1 relação "contrasta", que não é "contradiz". Ninguém leu os candidatos: as contagens dizem que há o que ordenar, não que é bom.
- **Passada 3:** a tela da semente ainda oferecia "mais a web", que a passada 4 tirou.
- **Passada 4:** "cerca de 2 mil tokens" por chamada é otimista; a chamada estruturada de hoje tem mediana de 3 mil. E a semente em texto precisa de um vetor local, que pode esperar na fila; as pistas saem "quase na hora".
- **Passada 5:** o crítico não julga "trivialidade"; fica só a conferência de apoio e a checagem de novidade interna por busca.

### O que não aceitei

- **Esconder a Tensão quando ela não acha nada.** Fica visível com zero: é decisão sua que ela esteja lá, e o zero também informa.

A proposta final está em [ideias-emergentes-proposta.md](ideias-emergentes-proposta.md).
