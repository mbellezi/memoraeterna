# Guia do teste do Memora Eterna

Este guia é para você testar a versão final do app com o seu uso real. Cada ponto que não pede resposta
sua diz isso na própria frase. Os nomes de botões, menus e ajustes estão escritos como aparecem na
tela, entre aspas.

Commit da versão em teste (o identificador da versão exata do código; é preenchido na entrega):

ab3f607a1c4a1f7b1dead75340b3f736840c9cff

Pasta da versão em teste (onde fica a cópia do código nessa versão; também é preenchida na entrega):

/Users/marcosbellezi/Projetos/memoraeterna-teste

## Como abrir o app para o seu teste

O jeito mais simples: dê dois cliques no ícone "Memora Eterna (teste)", na Mesa do Mac. Ele roda os dois
comandos abaixo por você, sem abrir o Terminal, e guarda o que o Terminal mostraria no arquivo
`~/Library/Logs/Memora-teste.log` (só neste Mac; ele recomeça a cada abertura). Se o app já estiver aberto, o ícone
não abre uma segunda cópia. Para encerrar, feche a janela do app ou use ⌘Q.

Se preferir o Terminal, o resultado é o mesmo. Abra o Terminal do Mac e rode os dois comandos abaixo, um depois do outro.

```sh
cd <pasta da versão em teste>
MEMORA_USER_DATA_DIR="$HOME/Memora-teste" npm run dev -w @app/desktop
```

1. Troque `<pasta da versão em teste>` pelo caminho escrito na linha "Pasta da versão em teste", no
   começo deste guia. Ela guarda a cópia do código na versão acima.
2. `MEMORA_USER_DATA_DIR` é a variável que diz ao app em que pasta guardar os dados. Com o valor acima,
   a pasta `Memora-teste`, na sua pasta pessoal, passa a guardar tudo o que o app criar no teste: banco
   de dados, notas, fontes e ajustes. Essa pasta é o "perfil" do teste; ela é criada na primeira vez e
   fica fora da pasta do código. `npm run dev` é o que inicia o app.
3. Não abra o app sem a parte `MEMORA_USER_DATA_DIR="$HOME/Memora-teste"`. Sem ela, o app abriria o perfil
   padrão do seu Mac, que deve ficar como está. O caminho tem de começar por `/` depois de expandido
   (o `$HOME` já faz isso); um caminho em branco ou relativo faz o app se recusar a abrir.
4. O comando fica rodando no Terminal enquanto o app está aberto. Para encerrar, feche a janela do app ou
   use ⌘Q. O app desliga o banco de dados antes de fechar, então espere ele sumir.
5. Para abrir de novo depois, rode só o segundo comando, dentro da mesma pasta.

Este ponto não pede resposta sua.

## O que você vê na primeira vez

Como `Memora-teste` começa vazia, o app abre direto na configuração inicial, em três etapas que aparecem
no alto da janela: "Idiomas", "Configuração da IA" e "Primeira fonte". "Pular a configuração" fica no canto
direito do alto, e "Voltar" e "Continuar" levam de uma etapa à outra.

1. "Quais idiomas você usa?": você escolhe o "Idioma da interface" e o "Idioma do conteúdo". O segundo é
   o idioma em que os nomes e as visões gerais dos tópicos são escritos, qualquer que seja o idioma da
   fonte. Os dois podem ser mudados depois em Ajustes.
2. "Como a IA deve trabalhar?": três cartões, "Local", "Híbrida" e "Nuvem". Cada um mostra o tamanho do
   download e uma estimativa de custo, e o app marca com "Recomendada para este computador" o que ele
   acha mais adequado ao seu Mac. A escolha é sua; cada opção faz o seguinte:
   - "Local": a busca por significado, a conferência das conexões e a escrita rodam neste Mac.
   - "Híbrida": a busca e a conferência das conexões rodam neste Mac; a escrita e as respostas usam o seu
     modelo na nuvem.
   - "Nuvem": a escrita e as respostas usam o seu modelo na nuvem; as conexões são conferidas neste Mac
     quando há um modelo para isso, e pela nuvem quando não há.
   Nas duas opções com nuvem, o app pede para você entrar no modelo de escrita ("Assinatura do ChatGPT"
   ou "Chave de API"). O botão "Entrar com o ChatGPT" abre o navegador. Esse passo é só seu: eu não
   consigo entrar por você. Depois o botão "Configurar" instala os modelos e verifica cada parte; os
   downloads continuam em segundo plano se você sair da tela.
3. "Adicione sua primeira fonte": a tela diz "Solte arquivos aqui, ou escolha como começar". Depois da
   escolha, você vai direto para a fonte em "Explorar" e vê as notas chegando. A qualquer momento, ⌘N
   abre o mesmo caminho de qualquer tela.

A janela principal tem, à esquerda, "Início", "Explorar", "Biblioteca", "Entrada" (a Caixa de entrada) e
"Mapa", e "Ajustes" na parte de baixo (atalho ⌘,). No alto ficam a busca "Buscar, abrir ou perguntar…"
(⌘K), o botão de Atividade (descrito no ponto 2 de "Como me contar o que aconteceu") e "Adicionar".

O Jardineiro é o trabalho que o Memora faz em segundo plano: arruma a árvore de tópicos e as conexões, e
quase tudo o que ele faz tem "Desfazer".

## Dois cuidados para o começo do teste (a escolha é sua)

O plano do teste pede começar com duas travas de segurança. Você pode escolher outra coisa no começo; eu
pergunto antes de você abrir o app pela primeira vez.

1. Autonomia em "Sugerir". Fica em "Ajustes" › "Conhecimento" › "Autonomia", com três opções:
   "Desligada" (nada é escrito por IA em segundo plano; as notas ainda ganham lugar na árvore), "Sugerir"
   (o Jardineiro propõe cada mudança e espera você decidir na Caixa de entrada) e "Automática" (aplica e
   guarda "Desfazer"). O app novo começa em "Automática"; para seguir o plano, mude para "Sugerir" depois
   da configuração inicial.
2. Um teto de 200 chamadas por dia do Jardineiro à sua assinatura, na primeira semana. Hoje o app usa um
   teto de 800 chamadas por dia para assinaturas, e esse número não tem ajuste na tela. Se você quiser os
   200 do plano, eu ajusto isso no perfil `Memora-teste`, com o app fechado e só com o seu sim; se não,
   fica em 800.

## O que experimentar

Tudo o que você quiser, na ordem que quiser. Os itens abaixo são os que o plano do teste pede:

- importar as suas próprias fontes depois da configuração;
- ler os tópicos e seguir as conexões entre as notas;
- perguntar na busca e abrir uma citação da resposta;
- decidir na "Caixa de entrada" com "Manter", "Remover" e "Dispensar";
- passar pelos Ajustes e pelas visões do "Mapa".

Opcional: dizer o que achou da qualidade da árvore de tópicos e se alguma reorganização automática te
incomodou. Nada aqui tem prazo nem pede resposta sua.

## Como me contar o que aconteceu

O app não guarda um arquivo de registro e não tem botão de exportar. Por isso, o que eu consigo ver vem
do que você me contar e do que o próprio app mostra nos Ajustes.

1. Me conte, no chat, o que você fez, mais ou menos a que horas, o que esperava e o que viu. Junte uma
   captura de tela (⇧⌘4 seleciona uma área da tela no Mac).
2. Para eu saber onde olhar, o app mostra o que fez em "Ajustes" › "Avançado e diagnóstico" (⌘, abre os
   Ajustes). Você não precisa copiar nada de lá; basta me dizer o que viu, ou me mandar uma captura:
   - "Registro de chamadas de IA": uma tabela das últimas chamadas a um modelo, local ou na nuvem, com as
     colunas "Quando", "Trabalho", "Modelo", "Tempo", "Tokens" e "Resultado". O filtro "Só com falha"
     deixa só as que falharam, e "Todas" volta à lista inteira. Clicar numa linha abre os detalhes
     daquela chamada ali mesmo: quando foi, quanto durou, o motivo quando falhou, tokens e custo, e as
     fontes. O prompt e a resposta só aparecem se "Prompts e respostas completos" estava ligado quando
     a chamada foi feita. É só de leitura; "Apagar registros antigos…" existe, mas você não precisa
     usar.
   - "Histórico de trabalhos": uma tabela dos trabalhos em segundo plano que terminaram, com "Quando",
     "Trabalho", "Resultado" e "Duração". O dia a dia fica na Atividade.
   - Atividade: é o botão de status no alto da janela, entre a busca e "Adicionar" (o texto dele muda, por
     exemplo "Tudo em dia"). Ele abre um painel com "Agora", "Em espera", "Precisa de você", "Concluído" e
     "Orçamento".
3. Quando algo se repete, ligue "Diagnósticos das operações" (em "Avançado e diagnóstico", no grupo
   "Diagnóstico") e repita o que você fez; com ele ligado, o app registra mais etapas. Só se você não se
   importar, ligue também "Prompts e respostas completos". O app pergunta "Guardar prompts e respostas
   completos?" antes de ligar, com o botão "Ligar a captura", e avisa que isso guarda o texto inteiro das
   fontes no banco do perfil `Memora-teste`, o que pode ocupar bastante espaço. Desligue os dois depois.
   Desligar "Diagnósticos das operações" já desliga "Prompts e respostas completos". Isso é escolha sua;
   sem eles eu trabalho só com o que você me contar.
4. Se eu precisar dos registros do app para entender algo, eu peço o seu sim primeiro. Você fecha o
   Memora, e eu faço uma cópia do perfil parado numa pasta de rascunho (uma pasta de trabalho minha,
   separada do seu perfil), sem usar nenhum serviço na internet. Só leio as tabelas de monitoramento e de
   trabalhos. A cópia é apagada quando eu termino de usá-la. Eu nunca abro o seu perfil
   `Memora-teste` com o app aberto.
5. Toda noite, às 23:00, o programa de medição verifica a mesma versão do app em cópias de rascunho, nunca
   na sua biblioteca. Cada medição termina, no máximo, às 08:00. O horário das 23:00 é o padrão que você
   aceitou em 16/11 e eu confirmo com você no começo do teste. O que você precisa saber:
   - Durante uma medição o Mac fica ligado na tomada e não dorme; a tela pode apagar. Fora dela, o Mac
     dorme normalmente. Se o Mac estiver dormindo às 23:00 e não acordar até as 23:30, aquela noite não
     é medida, e isso não atrapalha nada: uma noite pulada não conta nem quebra as três noites verdes
     seguidas que o teste exige.
   - Se você quiser que toda noite seja medida, pode deixar ligados, na tomada, o Amphetamine ou a opção
     "Impedir repouso automático" do macOS. É escolha sua e feita por você; eu não instalo nada.
   - Se o Memora estiver aberto às 23:00, a medição daquela noite não acontece. Se você abrir o Memora
     durante uma medição, ela para na hora, de propósito, para não disputar o Mac com você. Então, se
     quiser a noite medida, feche o Memora antes das 23:00 e só o abra de novo depois que a medição
     terminar.
   - Você não precisa fazer nada além disso. Toda manhã eu leio o resultado e só te aviso, em português,
     se algo ficou vermelho.

## Dois ajustes que eu te prometi avisar onde ficam

1. "Ajustes" › "Avançado e diagnóstico" › grupo "Calibração" › "Amostras de baixa confiança na Caixa de
   entrada". Fica desligado por padrão. Ligado, a "Caixa de entrada" passa a mostrar, até 20 por vez,
   conexões que o Jardineiro avaliou abaixo do ponto de sugerir, num grupo chamado "Amostras de
   calibração", cada uma com o texto "Amostra de baixa confiança". Elas servem para calibrar o que ele
   sugere: sua resposta cobre os dois lados do ponto de corte. Nada muda nas suas notas até você
   "Manter" ou "Remover" uma; desligado, elas saem da Caixa de entrada e nada fica guardado das que você
   não decidiu. É escolha sua ligar para o teste.
2. Os protótipos em 3D do Mapa não estão no app. Eles estão só na sua página de desenhos.

## Observações para você olhar (só notas, nada a responder)

Cada item abaixo é só uma nota do que já vimos ou do que eu assumi por você. Nenhum pede resposta; você
pode mudar qualquer padrão quando quiser, no mais tardar durante o teste. Os números vêm de testes
automáticos de novembro com bibliotecas pequenas de teste, não da sua; vou relê-los nas capturas da
versão final.

### O que vimos nos testes automáticos

- A Caixa de entrada contou 142 decisões depois de duas fontes. Durante a importação da primeira fonte, o
  botão de Atividade contou de 47 a 62 decisões, e a primeira árvore tinha cinco tópicos chamados "Tópico
  sem nome". Um tópico sem nome é um que ainda não recebeu o nome que a IA escreve.
- As notas da segunda fonte apareceram dentro do tópico da primeira, por exemplo "Estudo experimental do
  esquecimento › Memória, linguagem e aprendizagem". Isso diz respeito à qualidade da árvore, e quem
  avalia é você.
- Algumas entidades (os nomes e conceitos que as notas mencionam) não têm lugar na árvore: no teste, 1 das
  primeiras 200 não tinha. Se esse número é normal, é você quem julga.

### Padrões que o registro da fase anterior diz que você pode mudar

Eram padrões assumidos enquanto você estava fora. A lista segue o registro, e cada item descreve o que o
registro diz, não uma nova decisão:

- Mudanças de estrutura da árvore: as de risco alto ficam só propostas até você decidir; as de risco
  baixo são aplicadas com "Desfazer".
- Cores por tópico: só no desenho do grafo, sempre com o nome do tópico na legenda e na tabela.
- Clicar em "Adicionar" abre a escolha de arquivo; a seta ao lado oferece as outras formas.
- O rótulo da primeira destinação é "Início" (não "Hoje"), porque ela também abre a primeira vez.
- Um tamanho de título acima do máximo atual só entra com o seu aval.
- O tema fica nos Ajustes e na busca ⌘K, não na barra lateral. Não há ajuste de tamanho de leitura.
- A primeira fonte cai em "Explorar", com o painel da fonte em cima.
- O idioma das notas começa igual ao idioma do macOS, não igual ao da fonte.
- Um ajuste mudado em relação ao padrão aparece com um ponto cinza e a palavra "Alterado".
- Uma conexão sugerida sem probabilidade calculada (quando quem decide ainda não foi calibrado) vai para
  a Caixa de entrada com a frase "confiança desconhecida", sem número.
- Uma sugestão de conexão abaixo de confiança "alta", ou que contradiz, vai para a Caixa de entrada.
- Cabeçalho da nota: o título da nota, com a ideia numa linha de abertura. Data numa só forma curta
  (como "3 nov, 18:20").
- Conexões e sugestões são contadas separadamente: "N conexões · M sugestões".
- O botão de Atividade mostra "N decisões" e, parado por motivo, "Em pausa".
- A parte de uma obra aparece como "obra › parte".
- A árvore em "Explorar" conta notas e fontes juntas como "itens".

### Duas notas de custo e de contagem

- Importar pela rota paga (com chave de API, várias chamadas ao mesmo tempo) não foi testado e só rodaria
  com o seu sim, que ainda é seu.
- A contagem de decisões na Caixa de entrada é linear. Se a sua biblioteca tiver milhares de sugestões e
  a contagem ficar lenta, a alternativa é uma contagem limitada ("500+"). Relacionado: ao manter uma
  conexão de uma rodada de comparação, cada conexão abaixo de "alta" continua como uma sugestão própria;
  você pode preferir que mantê-la feche as outras.
