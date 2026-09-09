/**
 * Restaura acentos e formas corretas em português.
 * Palavras sem acento (esta, para, se) não são alteradas quando a forma é ambígua.
 */

const ABBREVIATIONS: Record<string, string> = {
  vc: 'você',
  vcs: 'vocês',
  tb: 'também',
  tbm: 'também',
  pq: 'porque',
  qdo: 'quando',
  blz: 'beleza',
  td: 'tudo',
  msg: 'mensagem',
  docs: 'documentos',
  hj: 'hoje',
  amnha: 'amanhã',
  qlq: 'qualquer',
  qq: 'qualquer',
  eh: 'é',
  ne: 'né',
  cpf: 'CPF',
  cnpj: 'CNPJ',
  pix: 'PIX',
  qnd: 'quando',
  qd: 'quando',
  vdd: 'verdade',
  agr: 'agora',
  pqc: 'por que',
  pqe: 'porque',
  mt: 'muito',
  mta: 'muita',
  mts: 'muitos',
  dps: 'depois',
  cmg: 'comigo',
  ctg: 'contigo',
  obg: 'obrigado',
  vlw: 'valeu',
  fds: 'fim de semana',
};

/** Formas sem acento que também são palavras válidas — não converter. */
const AMBIGUOUS = new Set([
  'a',
  'as',
  'e',
  'o',
  'os',
  'da',
  'das',
  'do',
  'dos',
  'de',
  'se',
  'por',
  'para',
  'pelo',
  'pela',
  'pelos',
  'pelas',
  'esta',
  'este',
  'estes',
  'estas',
  'esse',
  'essa',
  'em',
  'tem',
  'pode',
  'fora',
  'costa',
  'medico',
  'medica',
  'pratica',
  'publico',
  'secretaria',
  'politica',
  'modelo',
  'sabia',
  'sabado',
  'estatua',
  'corte',
  'sobre',
  'entre',
  'como',
  'mais',
  'mas',
  'que',
  'com',
  'um',
  'uma',
  'uns',
  'faca',
  'peca',
  'aco',
  'maca',
]);

/**
 * Palavras acentuadas / com ç. A busca é pela forma sem acento.
 * Só substitui quando existe um único destino.
 */
const ACCENTED_WORDS = `
não você vocês também então até já só número números informação informações
análise análises crédito créditos endereço endereços documentação documentações
atenção operação operações situação situações aprovação aprovações reprovação
negócio negócios após através mínimo mínima máximo máxima média médias
período períodos horário horários histórico históricos código códigos
título títulos válido válida inválidos inválido inválida público pública
públicos jurídicas jurídica jurídico jurídicos física físico mês três atrás
próximo próxima próximos próximas disponível disponíveis possível impossível
necessário necessária necessários necessárias responsável responsáveis
responsabilidade fácil difícil rápido rápida automática automático automáticos
correção transação transações função funções opção opções região regiões
razão razões órgão órgãos além nível níveis série ônibus alguém ninguém
país países saúde área áreas índice índices ótimo ótima péssimo péssima
último última últimos últimas único única únicos únicas água êxito êxito
óbvio óbvia útil úteis usuário usuários página páginas serviço serviços
benefício benefícios prejuízo prejuízos relatório relatórios funcionário
funcionários cartão cartões solicitação solicitações confirmação negociação
negociações renegociação quitação prestação prestações cláusula cláusulas
condição condições exceção exceções padrão padrões gerência sócio sócios
proprietário proprietários dívida dívidas débito débitos financeiro financeira
experiência experiências referência referências transferência transferências
assinará ciência eficiência urgência frequência frequência ocorrência
ocorrências consequência consequências existência exigência exigências
licença licenças sentença sentença diferença diferenças preferência
conferência conferências residência correspondência ambulância instância
ambulâncias tolerância tolerâncias relevância permanência assistência
consistência persistência resistência competência diligência inteligência
diligências inteligência consciência ausência presidência dependência
independência correspondências previdência evidência evidências tendência
tendências agência agências urgências audiência audiências recomendação
recomendações autorização autorizações notificação notificações atualização
atualizações localização localizações identificação identificação organização
organizações autorização avaliação avaliações orientação orientações
observação observações apresentação apresentações declaração declarações
explicação explicações descrição descrições inscrição inscrições
classificação classificação publicação publicações comunicação comunicações
administração administrações produção produções redução redução construção
construções instrução instruções reconstrução distribuição distribuições
contribuição contribuições instituição instituições reconstituição
constituição reconstituição substituição substituições composição
composições disposição disposições exposição exposições oposição oposições
proposição proposições posição posições superação recuperação recuperações
ocupação ocupações preocupação preocupações educação educações liquidação
liquidações cotação cotações anotação anotações numeração numeração
alteração alterações contemplação contemplação contratação contratações
demonstração demonstrações determinação determinações continuação
continuação enumeração enumeração especificação especificações
justificativa justificativas legislação legislações regulamentação
regulamentações fiscalização fiscalizações habilitação habilitações
inabilitação incompatibilidade incompatibilidade irregularidade irregularidades
regularidade conformidade confidencialidade autenticidade legitimidade
possibilidade possibilidades probabilidade probabilidade necessidade
necessidades finalidade finalidades estabilidade viabilidade visibilidade
visíveis visível invisível invisíveis acessível acessíveis incompatível
compatível compatíveis irreversível irreversíveis irreversível irreversível
inútil inúteis mútuo mútua anúncio anúncios cânone cânones ânimo ânimos
âmago ônibus órgão órgãos órfão órfã ômega ômegas
amanhã atrás atrás através após após até até já já só só é é
será serão seria seriam fôramos fôsseis
estão estamos estávamos estás está estou
têm
saída saídas
ação ações fração frações lição lições nação nações estação estações
reunião reuniões opinião opiniões ocasião ocasiões visão visões decisão
decisões revisão revisões precisão precisão previsão previsões televisão
invasão invasões extensão extensões compreensão compreensões dimensão
dimensões pensão pensões tensão tensões retenção retenções menção menções
invenção invenções prevenção prevenções intervenção intervenções
contenção contenções detenção detenções contenção
irmão irmãos irmã irmãs órfão
avião aviões caminhão caminhões coração corações limão limões
cidadão cidadãos pão pães mão mãos chão
capitão capitães alemão alemães
café cafés pé pés freguês fregueses
francês francesa português portuguesa inglês inglesa
mês meses
três
atrás
além
dólar dólares
índice
técnico técnica técnicos técnicas
científico científica
econômico econômica
eletrônico eletrônica
mecânico mecânica
público
doméstico doméstica
prático prática
físico física
químico química
médico médica
político política
histórico
básico básica
clássico clássica
típico típica
único
óbvio
próprio própria próprios próprias
sábio sábia
rápido
lógico lógica
ilógico
psicológico psicológica
pedagógico pedagógica
estratégico estratégica
tático tática
crítico crítica
analítico analítica
automático
sistemático sistemática
problemático problemática
simbólico simbólica
numérico numérica
genérico genérica
específico específica específicos específicas
eletrônico
telefônico telefônica
fotográfico fotográfica
geográfico geográfica
biológico biológica
tecnológico tecnológica
patológico
cronológico
teórico teórica
retórico retórica
metafórico
periódico periódica
metódico metódica
jurídico jurídica
legítimo legítima
ilegítimo
anônimo anônima
sinônimo
antônimo
homônimo
acrônimo
fenômeno fenômenos
economês
português
espanhol
francês
inglês
alemão
italiano
chinês
japonês
russo
árabe
índio índia
sócio
cônjuge cônjuges
ônibus
táxi
útil
inútil
mísero mísera
íntegro íntegra íntegros íntegras
ímpeto
êxito
êxito
ânimo
âncora âncoras
ângulo ângulos
âmbar
âmago
ânion
óxidos óxido
óleo óleos
óculos
ócio
ódio ódios
órbita órbitas
órfão
órgão
ótimo
pérola pérolas
pêndulo
pêssego pêssegos
pônei
pôr-do-sol
rádio rádios
régua réguas
rótulo rótulos
sábado sábados
século séculos
símbolo símbolos
síntese
síntese
tênis
término
térmica
túnel túneis
vídeo vídeos
vírgula vírgulas
vítima vítimas
vitória vitórias
ônibus
água-viva
àquele àquela àqueles àquelas
àquilo
olá
maçã maçãs
coração
cabeça
braço braços
aço
faça
peça peças
preço preços
processo
início inícios
princípio princípios
benefício
exercício exercícios
ofício ofícios
edifício edifícios
sacrifício
artifício
índice
apêndice
cúmplice
simples
através
atrás
depois
número
números
câmera câmeras
câmara câmaras
família famílias
memória memórias
glória
história histórias
categoria categorias
calória calórias
auditoria
tesouraria
secretaria
gerência
presidência
diretoria
tesouraria
assessoria
consultoria
supervisão
coordenação
operação
manutenção
conservação
preservação
observação
reserva
análise
síntese
tese teses
hipótese hipóteses
prognóstico
diagnóstico
prognóstico
estatística estatísticas
matemática
gramática
prática
didática
ética
estética
política
climática
dramática
automática
problemática
sistemática
pragmática
enigmática
fanática
asiática
adriática
atlântica
pacífica
científica
magnífica
específica
terrífica
prolífica
honorífica
beatífica
pacífica
`.replace(/\s+/g, ' ');

function fold(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function applyWordCase(original: string, replacement: string): string {
  if (!original) return replacement;
  if (original === original.toUpperCase() && original.length > 1) {
    return replacement.toUpperCase();
  }
  if (original[0] === original[0].toUpperCase()) {
    return replacement.charAt(0).toUpperCase() + replacement.slice(1);
  }
  return replacement;
}

const ACCENT_INDEX: Map<string, string> = (() => {
  const map = new Map<string, string>();
  const collisions = new Set<string>();
  for (const raw of ACCENTED_WORDS.split(' ')) {
    const word = raw.trim().toLowerCase();
    if (!word || word.length < 2) continue;
    const key = fold(word);
    if (key === word) continue;
    if (collisions.has(key)) continue;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, word);
    } else if (existing !== word) {
      map.delete(key);
      collisions.add(key);
    }
  }
  return map;
})();

function correctWord(word: string): string {
  if (!word) return word;
  const lower = word.toLowerCase();
  const abbr = ABBREVIATIONS[lower];
  if (abbr) return applyWordCase(word, abbr);

  const key = fold(word);
  if (AMBIGUOUS.has(key)) return word;
  if (key.length < 3 && key !== 'so' && key !== 'ja' && key !== 'ate') return word;

  const accented = ACCENT_INDEX.get(key);
  if (!accented) return word;
  if (fold(accented) !== key) return word;
  return applyWordCase(word, accented);
}

function correctCompletedWords(text: string): string {
  return text.replace(/[A-Za-zÀ-ÿ]+/g, (word) => correctWord(word));
}

function capitalizeSentences(text: string): string {
  return text.replace(/(^|[.!?]\s+)([a-zà-ü])/g, (_, prefix: string, letter: string) => {
    return `${prefix}${letter.toUpperCase()}`;
  });
}

export function applyPtBrAutocorrect(text: string): string {
  return capitalizeSentences(correctCompletedWords(text));
}

export function autocorrectWhileTyping(previous: string, next: string): string {
  if (next.length < previous.length) return next;
  const last = next.slice(-1);
  if (!/[\s.,;:!?)\]]/.test(last)) return next;
  return applyPtBrAutocorrect(next);
}

export function autocorrectOnCommit(text: string): string {
  return applyPtBrAutocorrect(text);
}
