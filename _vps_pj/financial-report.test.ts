/**
 * Calibração do apurador financeiro contra um extrato sintético cujos totais
 * reproduzem um laudo real (entradas 2.508,20 / saídas 2.542,62 / classificação C).
 *
 * Compilar e rodar isolado — o serviço não tem dependências externas:
 *   tsc --target es2022 --module nodenext --moduleResolution nodenext --strict \
 *       --outDir out financial-report.service.ts financial-report.test.ts
 *   node out/financial-report.test.js
 */
import { buildFinancialReport, formatBRL } from './financial-report.service.js';

function fmt(value: number): string {
  return value
    .toFixed(2)
    .replace('.', ',')
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

type Row = [string, string, number, 'C' | 'D'];

const rows: Row[] = [
  ['01/06/2026', 'Pix - Recebido AMANDA MIRANDA', 500.0, 'C'],
  ['02/06/2026', 'Pix - Enviado JOSE SILVA', 519.1, 'D'],
  ['04/06/2026', 'Pix - Recebido AMANDA MIRANDA', 419.0, 'C'],
  ['05/06/2026', 'Pix - Enviado MARIA SOUZA', 435.0, 'D'],
  ['08/06/2026', 'Pix - Recebido DILCEU SALOME', 414.0, 'C'],
  ['09/06/2026', 'Pix - Enviado PEDRO LIMA', 415.0, 'D'],
  ['11/06/2026', 'Pix - Recebido CARLA DIAS', 300.0, 'C'],
  ['12/06/2026', 'Pix - Enviado JOAO PEREIRA', 300.0, 'D'],
  ['15/06/2026', 'Pix - Recebido FERNANDA ROCHA', 250.0, 'C'],
  ['16/06/2026', 'Pix - Enviado ANA CLARA', 250.0, 'D'],
  ['18/06/2026', 'Pix - Recebido ROBERTO ALVES', 267.4, 'C'],
  ['19/06/2026', 'Pagamento de boleto BANCO DO BRASIL S.A. - SETOR P', 202.63, 'D'],
  ['20/06/2026', 'Transferencia entre contas proprias', 250.0, 'C'],
  ['22/06/2026', 'Compra debito SUPERMERCADO BOM PRECO', 300.0, 'D'],
  ['24/06/2026', 'Deposito em dinheiro ATM', 100.0, 'C'],
  ['25/06/2026', 'Compra cartao IFOOD DELIVERY', 45.9, 'D'],
  ['26/06/2026', 'Compra LANCHONETE DO ZE', 32.5, 'D'],
  ['27/06/2026', 'Estorno de tarifa', 7.8, 'C'],
  ['30/06/2026', 'Compra PASTELARIA CENTRAL', 42.49, 'D'],
];

const opening = 42.15;
let balance = opening;

const lines: string[] = [
  'BANCO DO BRASIL S.A.',
  'Extrato de Conta Corrente',
  'Cliente: DRIENE DE SOUZA ESTEVES',
  'CPF: 576.425.098-63',
  'Agencia: 2991-2    Conta: 45833-3',
  'Periodo: 01/06/2026 a 30/06/2026',
  '',
  `Saldo Anterior                                        ${fmt(opening)} C`,
];

for (const [date, description, amount, marker] of rows) {
  balance = Math.round((balance + (marker === 'C' ? amount : -amount)) * 100) / 100;
  lines.push(
    `${date}  ${description.padEnd(52)} ${fmt(amount).padStart(10)} ${marker}   ${fmt(balance).padStart(10)} ${balance < 0 ? 'D' : 'C'}`
  );
}
lines.push(`Saldo Final                                           ${fmt(balance)} C`);

const payslip = `
DEMONSTRATIVO DE PAGAMENTO
Empregador: LUCAS JOSE MOURO
Competencia: 06/2026
Salario Base                                    2.045,00
001  Salario Mensal                             2.045,00
902  Desconto Emprestimo Consignado BANCO BMG     185,30
903  INSS                                         163,60
Total de Proventos                              2.045,00
Valor Liquido                                   1.696,10
`;

const ctps = `
CTPS DIGITAL
Empregador: LUCAS JOSE MOURO
Data de Admissao: 24/03/2026
Salario: 2.045,00
Situacao: vinculo ativo
`;

const report = buildFinancialReport({
  statementText: lines.join('\n'),
  payslipText: payslip,
  employmentText: ctps,
  clientNameHint: 'DRIENE DE SOUZA ESTEVES',
});

const expected: Array<[string, unknown, unknown]> = [
  ['Cliente', report.client_name, 'DRIENE DE SOUZA ESTEVES'],
  ['CPF', report.cpf, '576.425.098-63'],
  ['Banco', report.bank, 'Banco do Brasil'],
  ['Agencia', report.agency, '2991-2'],
  ['Conta', report.account, '45833-3'],
  ['Periodo inicio', report.period_start, '01/06/2026'],
  ['Periodo fim', report.period_end, '30/06/2026'],
  ['Total de entradas', formatBRL(report.total_inflows), 'R$ 2.508,20'],
  ['Receita efetiva', formatBRL(report.effective_income), 'R$ 2.150,40'],
  ['Total de saidas', formatBRL(report.total_outflows), 'R$ 2.542,62'],
  ['Resultado', formatBRL(report.result), '-R$ 34,42'],
  ['Media entradas', formatBRL(report.avg_monthly_inflows), 'R$ 2.508,20'],
  ['Media saidas', formatBRL(report.avg_monthly_outflows), 'R$ 2.542,62'],
  ['Comprometimento', `${report.commitment_pct.toFixed(2)}%`, '101.37%'],
  ['Apostas', report.gambling.found, false],
  [
    'Financeiras',
    `${report.financial_institutions.found} ${formatBRL(report.financial_institutions.total)}`,
    'true R$ 202,63',
  ],
  ['Emprestimos extrato', report.loans.found, false],
  ['Saldo negativo', report.negative_balance.found, false],
  ['Cheque especial', report.overdraft.found, false],
  ['Discricionarios', formatBRL(report.discretionary.total), 'R$ 120,89'],
  ['Previsibilidade', report.predictability, 'BAIXA'],
  ['Classificacao', report.grade, 'C'],
  ['Reconciliacao', report.reconciliation.ok, true],
  ['Qualidade parse', report.parse_quality, 'alta'],
  ['Holerite emprestimo', report.payslip?.has_loan, true],
  ['Holerite salario base', formatBRL(report.payslip?.base_salary ?? 0), 'R$ 2.045,00'],
  ['Holerite liquido', formatBRL(report.payslip?.net ?? 0), 'R$ 1.696,10'],
  ['Vinculo admissao', report.employment?.since, '24/03/2026'],
];

let failures = 0;
for (const [label, actual, want] of expected) {
  const ok = String(actual) === String(want);
  if (!ok) failures += 1;
  console.log(
    `${ok ? 'OK  ' : 'FALHA'} ${label.padEnd(22)} obtido=${String(actual).padEnd(26)} esperado=${String(want)}`
  );
}

const wrongKind = report.transactions.filter(
  (tx, i) => tx.kind !== (rows[i]?.[3] === 'C' ? 'entrada' : 'saida')
);
if (wrongKind.length) {
  failures += wrongKind.length;
  console.log('\nLANCAMENTOS COM SINAL ERRADO:');
  for (const tx of wrongKind) console.log(' ', JSON.stringify(tx));
}

/* ------------------------------------------------------------------ */
/* Layout Bradesco Celular: histórico acima, contraparte abaixo e as   */
/* colunas Crédito/Débito colapsadas num único valor pelo pdftotext.   */
/* O sinal só pode sair da variação do saldo.                          */
/* ------------------------------------------------------------------ */

const bradesco = [
  'Bradesco Celular',
  '  Data: 04/09/2026 - 12h18',
  '  Nome: LUANA ALVES DIAS',
  '',
  'Extrato de: Agência: 2093 | Conta: 1010210-3 | Movimentação entre: 07/07/2026 e 04/09/2026  Folha: 1/2',
  '',
  'Data  Histórico  Docto.  Crédito (R$)  Débito (R$)  Saldo (R$)',
  '',
  '06/07/2026  COD. LANC. 0  0,00  1.323,59',
  '',
  '  PIX QR CODE ESTATICO',
  '07/07/2026  0917119  184,31  1.139,28',
  '  DES: CLARO 07/07',
  '',
  '  PIX QR CODE DINAMICO',
  '  1023511  1.005,84  133,44',
  '  DES: BANCO CSF SA 07/07',
  '',
  '  PIX ENVIADO',
  '10/07/2026  1835189  27,00  106,44',
  '  DES: 64.562.950 JULIANA DA 10/07',
  '',
  '  PIX QR CODE DINAMICO',
  '  1652543  100,00  6,44',
  '  DES: CINESYSTEM CINEMAS 12/07',
  '',
  '  PIX RECEBIDO',
  '14/07/2026  2143174  1.030,43  1.036,87',
  '  REM: ITT AUTOMACAO E CERTI 14/07',
  '',
  '  PIX QR CODE ESTATIC',
  '16/07/2026  0805233  195,00  1.231,87',
  '  REM: LUANA ALVES DIAS 16/07',
  '',
  '  PAGTO ELETRON COBRANCA',
  '28/08/2026  0000391  231,87  1.000,00',
  '  BANCO BRADESCARD S/A',
  '',
  'Total  1.225,43  1.549,02  1.000,00',
].join('\n');

const bradescoReport = buildFinancialReport({
  statementText: bradesco,
  clientNameHint: 'Luana Alves Dias',
});

console.log('\n=== LAYOUT BRADESCO (multilinha, sinal pelo saldo) ===');

const bradescoExpected: Array<[string, unknown, unknown]> = [
  ['Cliente', bradescoReport.client_name, 'LUANA ALVES DIAS'],
  ['Banco', bradescoReport.bank, 'Bradesco'],
  ['Agencia', bradescoReport.agency, '2093'],
  ['Conta', bradescoReport.account, '1010210-3'],
  ['Periodo inicio', bradescoReport.period_start, '07/07/2026'],
  ['Periodo fim', bradescoReport.period_end, '04/09/2026'],
  ['Lancamentos', bradescoReport.transactions_count, 7],
  ['Saldo anterior', formatBRL(bradescoReport.reconciliation.opening_balance ?? -1), 'R$ 1.323,59'],
  ['Total de entradas', formatBRL(bradescoReport.total_inflows), 'R$ 1.225,43'],
  ['Total de saidas', formatBRL(bradescoReport.total_outflows), 'R$ 1.549,02'],
  ['Reconciliacao', bradescoReport.reconciliation.ok, true],
  ['Qualidade parse', bradescoReport.parse_quality, 'alta'],
  // Pix de 195,00 vindo dela mesma não é renda: 1.225,43 - 195,00
  ['Receita efetiva', formatBRL(bradescoReport.effective_income), 'R$ 1.030,43'],
  ['Financeiras', bradescoReport.financial_institutions.found, true],
  ['Discricionarios', formatBRL(bradescoReport.discretionary.total), 'R$ 100,00'],
];

for (const [label, actual, want] of bradescoExpected) {
  const ok = String(actual) === String(want);
  if (!ok) failures += 1;
  console.log(
    `${ok ? 'OK  ' : 'FALHA'} ${label.padEnd(22)} obtido=${String(actual).padEnd(26)} esperado=${String(want)}`
  );
}

const expectedKinds: Array<[string, string]> = [
  ['CLARO', 'saida'],
  ['BANCO CSF', 'saida'],
  ['JULIANA', 'saida'],
  ['CINESYSTEM', 'saida'],
  ['ITT AUTOMACAO', 'entrada'],
  ['LUANA ALVES DIAS', 'entrada'],
  ['BRADESCARD', 'saida'],
];
const expectedCategories = [
  'pix_enviado',
  'instituicao_financeira',
  'pix_enviado',
  'discricionario',
  'pix_recebido',
  'transferencia_propria',
  'instituicao_financeira',
];
console.log('\n--- SINAL POR LANCAMENTO ---');
bradescoReport.transactions.forEach((tx, i) => {
  const [needle, wantKind] = expectedKinds[i] ?? ['?', '?'];
  const ok =
    tx.description.toUpperCase().includes(needle) &&
    tx.kind === wantKind &&
    tx.category === expectedCategories[i];
  if (!ok) failures += 1;
  console.log(
    `${ok ? 'OK  ' : 'FALHA'} ${tx.kind.padEnd(7)} ${formatBRL(tx.amount).padStart(12)} ${tx.category.padEnd(22)} ${tx.description.slice(0, 45)}`
  );
});

/* ------------------------------------------------------------------ */
/* Carteira de Trabalho Digital: rótulo numa linha, valor na seguinte, */
/* e a data de admissão vem antes da palavra "Admissão".               */
/* ------------------------------------------------------------------ */

const ctpsDigital = [
  'Carteira de Trabalho Digital',
  '  Data de emissão: 07/05/2020',
  '',
  '  Dados Pessoais',
  '  Nome civil',
  '  LUANA ALVES DIAS',
  '  CPF  Sexo  Data de nascimento  Nacionalidade',
  '  322.166.748-50  Feminino  14/05/1985  Brasileira',
  '',
  'Contratos de trabalho',
  '01/11/2013 - Aberto',
  'Empregador',
  'RIBEIRO CONTABILIDADE E CONSULTORIA LTDA',
  'CNPJ RAIZ: 55.633.186',
  '',
  'Cargo  CBO Cargo',
  'AUXILIAR DE CONTABILIDADE  4131-10',
  'Tipo de contrato',
  'Prazo indeterminado',
  '',
  'Salário contratual',
  'R$ 2.272,73 por mês',
  '',
  'Tipo de admissão',
  'Transferência de empresa do mesmo grupo econômico',
  '',
  'ANOTAÇÕES',
  '02/01/2025 - Salário definido para R$ 2.272,73 Por mês',
  '02/07/2024 - Salário definido para R$ 1.920,00 Por mês',
  '01/03/2023 - Salário definido para R$ 1.800,00 Por mês',
  '01/11/2013 - Admissão',
].join('\n');

const ctpsReport = buildFinancialReport({
  statementText: bradesco,
  employmentText: ctpsDigital,
  clientNameHint: 'Luana Alves Dias',
  cpfHint: '32218874850',
});

console.log('\n=== CARTEIRA DE TRABALHO DIGITAL ===');

const ctpsExpected: Array<[string, unknown, unknown]> = [
  ['Empregador', ctpsReport.employment?.employer, 'RIBEIRO CONTABILIDADE E CONSULTORIA LTDA'],
  ['Admissao', ctpsReport.employment?.since, '01/11/2013'],
  // Salário vigente, não o histórico de anotações.
  ['Salario contratual', formatBRL(ctpsReport.employment?.salary ?? 0), 'R$ 2.272,73'],
  ['Vinculo ativo', ctpsReport.employment?.active, true],
  // CPF impresso na CTPS vence o cadastro do CRM.
  ['CPF', ctpsReport.cpf, '322.166.748-50'],
];

for (const [label, actual, want] of ctpsExpected) {
  const ok = String(actual) === String(want);
  if (!ok) failures += 1;
  console.log(
    `${ok ? 'OK  ' : 'FALHA'} ${label.padEnd(22)} obtido=${String(actual).padEnd(42)} esperado=${String(want)}`
  );
}

console.log(failures ? `\n${failures} FALHA(S)` : '\nTODOS OS CHECKS PASSARAM');
process.exit(failures ? 1 : 0);
