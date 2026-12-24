// Game catalogue: descriptions, instructor settings and comprehension checks.
import { DEFAULTS, GAME_LABELS, normalizeConfig, variableCost, marginalCost, marginalProduct, laborHours, fixedMarketPrice, benchmarks, costsModel, PARTNER_GAMES } from './engine.js';
import { hasRivals, rivalCount, outlook, roundConfig, brandAfter } from './rivals.js';

export { GAME_LABELS, normalizeConfig };
/** The game's name. As an assignment, the repeated prisoner's dilemma is not "live". */
export const gameLabel = (gameType, assignment) => (assignment && gameType === 'pd_live' ? "Repeated prisoner's dilemma" : GAME_LABELS[gameType]);
export const MARKETS = ['competitive', 'monopolistic', 'oligopoly', 'monopoly'];

// Production stories: same economics, different names. Instructors can edit every label and number.
export const STORIES = {
  bakery: { business: 'bakery', product: 'loaf', product_plural: 'loaves', material_name: 'flour and ingredients', material_unit: 'lb', material_qty: 0.25, material_price: 2 },
  pizza: { business: 'pizzeria', product: 'pizza', product_plural: 'pizzas', material_name: 'dough and toppings', material_unit: 'lb', material_qty: 0.25, material_price: 2 },
  coffee: { business: 'coffee cart', product: 'cup', product_plural: 'cups', material_name: 'coffee beans and milk', material_unit: 'serving', material_qty: 1, material_price: 0.5 },
};
// Stories for the costs game (same numbers, different words).
export const COST_STORIES = {
  bakery: { business: 'bakery', product: 'loaf', product_plural: 'loaves', worker: 'baker', worker_plural: 'bakers',
    material_name: 'flour', material_unit: 'lb', material_qty: 0.5, material_price: 1.2, extras_name: 'yeast, salt and sugar',
    package_name: 'paper bag', energy_name: 'gas for the oven', lease_name: 'mixer and display case', sublet_name: 'a caterer', sunk_name: 'oven' },
  pizza: { business: 'pizzeria', product: 'pizza', product_plural: 'pizzas', worker: 'cook', worker_plural: 'cooks',
    material_name: 'cheese', material_unit: 'lb', material_qty: 0.25, material_price: 2.4, extras_name: 'dough, sauce and toppings',
    package_name: 'pizza box', energy_name: 'wood for the oven', lease_name: 'dough mixer and freezer', sublet_name: 'a cooking school', sunk_name: 'pizza oven' },
  coffee: { business: 'coffee cart', product: 'cup', product_plural: 'cups', worker: 'barista', worker_plural: 'baristas',
    material_name: 'coffee beans', material_unit: 'oz', material_qty: 0.5, material_price: 1.2, extras_name: 'milk and sugar',
    package_name: 'cup and lid', energy_name: 'electricity for the machines', lease_name: 'grinder and fridge', sublet_name: 'a juice vendor', sunk_name: 'espresso machine' },
};

// The costs game's bills. Each one is sorted twice in step 1: does it still cost you if you close
// (yes / no / already paid), and is it fixed or variable? The easy version only has fixed and variable costs.
export const CLOSE_CHOICES = [['yes', 'Yes'], ['no', 'No'], ['sunk', 'Already paid']];
export const FV_CHOICES = [['fixed', 'Fixed'], ['variable', 'Variable']];
export function costBills(c) {
  const P = c.period;
  const easy = c.level === 'easy';
  const one = /^[aeiou]/i.test(c.package_name) ? 'an' : 'a';
  const r2 = (v) => Math.round(v * 100) / 100;
  const all = [
    { id: 'rent', close: 'yes', fv: 'fixed', item: 'Rent', amount: c.rent, per: `per ${P}`,
      text: `Rent: ${money2(c.rent)} per ${P}. You signed a one-year rental agreement.` },
    { id: 'sunk', close: 'sunk', fv: null, item: `${cap(c.sunk_name)} (bought last year)`, amount: c.sunk_cost, per: 'once', skip: easy,
      text: `The ${c.sunk_name} you bought last year for ${money2(c.sunk_cost)}. It can't be returned or resold.` },
    { id: 'lease', close: 'no', fv: 'fixed', item: `Lease: ${c.lease_name}`, amount: c.lease, per: `per ${P}`, skip: easy || !(c.lease > 0),
      text: `Leasing the ${c.lease_name}: ${money2(c.lease)} per ${P}. You can pause the lease on any ${P} you don't open.` },
    { id: 'material', close: 'no', fv: 'variable', item: cap(c.material_name), amount: r2(c.material_qty * c.material_price), per: `per ${c.product}`,
      note: `${c.material_qty} ${c.material_unit} × ${money2(c.material_price)}`,
      text: `${cap(c.material_name)}: each ${c.product} uses ${c.material_qty} ${c.material_unit}, at ${money2(c.material_price)} per ${c.material_unit}.` },
    { id: 'insurance', close: 'yes', fv: 'fixed', item: 'Insurance', amount: c.insurance, per: `per ${P}`,
      text: `Insurance: ${money2(c.insurance)} per ${P}, due whether or not you open.` },
    { id: 'wages', close: 'no', fv: 'variable', item: cap(c.worker_plural), amount: c.wage, per: `per ${c.worker}`,
      text: `${cap(c.worker_plural)}: ${money2(c.wage)} each per ${P}. There is room for up to ${c.output_list.length} (see the production table).` },
    { id: 'extras', close: 'no', fv: 'variable', item: cap(c.extras_name), amount: c.extras_cost, per: `per ${c.product}`, skip: !(c.extras_cost > 0),
      text: `${cap(c.extras_name)}: ${money2(c.extras_cost)} per ${c.product}.` },
    { id: 'ad', close: 'sunk', fv: null, item: 'Newspaper ad (prepaid)', amount: c.ad_cost, per: 'once', skip: easy || !(c.ad_cost > 0),
      text: `An ad in the local paper for this ${P}: ${money2(c.ad_cost)}, already paid, no refunds.` },
    { id: 'package', close: 'no', fv: 'variable', item: cap(c.package_name) + 's', amount: c.package_cost, per: `per ${c.product}`, skip: !(c.package_cost > 0),
      text: `${cap(c.package_name)}s: ${money2(c.package_cost)} each. Every ${c.product} goes in ${one} ${c.package_name}.` },
    { id: 'sublet', close: 'no', fv: 'fixed', item: `Income given up (${c.sublet_name})`, amount: c.sublet, per: `per ${P}`, skip: easy || !(c.sublet > 0),
      text: `${cap(c.sublet_name)} will pay you ${money2(c.sublet)} to use your space on any ${P} you close.` },
    { id: 'energy', close: 'no', fv: 'variable', item: cap(c.energy_name), amount: c.energy_cost, per: `per batch of ${c.batch_size} ${c.product_plural}`, skip: !(c.energy_cost > 0),
      text: `${cap(c.energy_name)}: ${money2(c.energy_cost)} for every batch of ${c.batch_size} ${c.product_plural}.` },
    { id: 'license', close: 'sunk', fv: null, item: 'Business license (this year)', amount: c.license_cost, per: 'once', skip: easy || !(c.license_cost > 0),
      text: `Business license: ${money2(c.license_cost)} for the year, paid in January.` },
    { id: 'card', close: 'no', fv: 'variable', item: 'Card fees', amount: r2(c.card_fee * 100), per: '% of sales', skip: !(c.card_fee > 0),
      text: `Card fees: ${pctTxt(c.card_fee)} of every sale. Every customer pays by card.` },
  ];
  return all.filter((b) => !b.skip);
}

const cap = (t) => String(t).charAt(0).toUpperCase() + String(t).slice(1);
const a_an = (w) => (/^[aeiou]/i.test(w) ? 'an' : 'a');
export const rentOf = (c) => c.fixed_cost * (1 - c.avoidable_share);
export const equipmentOf = (c) => c.fixed_cost * c.avoidable_share;
/**
 * The table a student decides from in an assignment, so no formula is needed. Monopoly: the highest price that sells each
 * quantity, and what it brings in. Perfect competition: the same at the market price. With rivals: how many customers each
 * price would bring if rivals kept last round's prices. Costs are left out in hard mode.
 * info = what the student sees this round; spend = this round's branding.
 */
export function roundTable(gameType, c, info = {}, spend = 0) {
  if (hasRivals(gameType)) return priceTable(gameType, c, info, spend);
  const mono = gameType === 'monopoly', hard = c.difficulty === 'hard';
  const top = mono ? c.demand_a : 121;
  const step = [10, 20, 25, 50, 100, 200, 500].find((x) => top / x <= 14) || 1000;
  const rows = [];
  for (let q = 0; q < top; q += step) {
    // Rounded down to the cent, so the price shown really does sell that many
    const most = (c.demand_a - q) / c.demand_b, price = mono ? Math.min(c.max_price, Math.floor(most * 100 + 1e-6) / 100) : c.market_price;
    rows.push({ q, price, revenue: q * price,
      ...(hard ? {} : { ...(mono ? { marginal_revenue: most > c.max_price ? c.max_price : (c.demand_a - 2 * q) / c.demand_b } : {}), total_cost: c.fixed_cost + variableCost(q, c), marginal_cost: marginalCost(q, c) }) });
  }
  return rows;
}

const myLook = (gameType, c, info, spend) => outlook(gameType, roundConfig(gameType, c, info), info.buyers, info.rivals, gameType === 'monopolistic' ? brandAfter(c, info.my_brand, spend) : 0);
export const rivalsAverage = (info) => info.rivals.reduce((s, r) => s + r.price, 0) / info.rivals.length;
/** Customers at one price, if rivals keep last round's prices. */
export const customersAt = (gameType, c, info, price, spend = 0) => myLook(gameType, c, info, spend).customers(Number(price));
function priceTable(gameType, c, info, spend) {
  const look = myLook(gameType, c, info, spend);
  const avg = rivalsAverage(info);
  const step = avg >= 8 ? 1 : avg >= 4 ? 0.5 : avg >= 2 ? 0.25 : 0.1;
  const mid = Math.round(avg / step), rows = [];
  for (let k = mid - 5; k <= mid + 5; k++) {
    const price = Math.round(k * step * 100) / 100;
    if (!(price > 0) || price > c.max_price) continue;
    const q = look.customers(price);
    rows.push({ price, q, revenue: q * price, ...(c.difficulty === 'hard' ? { hours: laborHours(q, c) } : { total_cost: c.fixed_cost + variableCost(q, c) + spend }) });
  }
  return rows;
}
/** What different branding budgets would do at one price: customers this round, and the brand strength they leave. */
export function brandTable(c, info, price) {
  return [0, 25, 50, 100, 150, 200, 300, 400].filter((b) => b <= c.max_branding)
    .map((spend) => ({ spend, q: customersAt('monopolistic', c, info, price, spend), brand: brandAfter(c, info.my_brand, spend) }));
}

const n2 = (v) => String(Math.round(v * 100) / 100);

/** Public goods: what you earn for a few contributions, by what the others put in on average. No formula needed. */
export function potTable(c) {
  const steps = [...new Set([0, 0.25, 0.5, 0.75, 1].map((x) => Math.round(x * c.endowment)))];
  const others = [...new Set([0, 0.5, 1].map((x) => Math.round(x * c.endowment)))];
  return { others, rows: steps.map((mine) => ({ mine, earn: others.map((o) => Math.round((c.endowment - mine + c.mpcr * (mine + (c.group_size - 1) * o)) * 100) / 100) })) };
}
/** Fishery: what happens to the lake if everyone catches the same number. */
export function lakeTable(c, stock, capacity) {
  const n = c.group_size, step = [1, 2, 5, 10, 20, 50].find((x) => c.max_catch / x <= 6) || 100;
  const each = []; for (let k = 0; k < c.max_catch; k += step) each.push(k);
  return [...each, c.max_catch].map((e) => { const caught = Math.min(stock, e * n), left = stock - caught;
    return { each: e, caught, left, next: Math.min(capacity, Math.floor(left * c.growth + 1e-9)), empty: left === 0 }; });
}

/** The formula behind the table, for a footnote. Nobody needs it to play. */
export function equationNote(gameType, c, info = {}, spend = 0) {
  const many = c.product_plural;
  if (gameType === 'public_goods') return `earnings = ${c.endowment} − your tokens + ${n2(c.mpcr)} × all the tokens in the pot, yours included.`;
  if (gameType === 'commons') return c.variant === 'simple' ? '' : `fish next season = ${n2(c.growth)} × (fish now − fish caught), but never more than ${c.fish_per_member * c.group_size}.`;
  if (gameType === 'monopoly') return `Q = ${n2(c.demand_a)} − ${n2(c.demand_b)} × P, where P is your price and Q is how many ${many} buyers want.`;
  if (gameType === 'competitive') return c.difficulty === 'hard' ? '' : `marginal cost = $${c.mc_intercept.toFixed(2)} + $${n3(c.mc_slope)} × Q, where Q is how many ${many} you make.`;
  const look = myLook(gameType, c, info, spend);
  return `customers = ${info.buyers} × w ÷ (w + ${n2(look.others)}), where w = e^(${n2(look.appeal)} − ${n3(look.lambda)} × your price). The ${n2(look.others)} stands for your rivals at last round's prices and for buying nothing.`;
}
const n3 = (v) => String(Math.round(v * 1000) / 1000);

/** In an assignment whose costs differ by attempt, exact costs exist only once an attempt has started. */
const costsVary = (c) => c.pace === 'self' && c.cost_change > 0 && c.scenarios > 1 && !c.costs_known;
export function productionLines(c) {
  if (costsVary(c)) {
    return [
      `Making ${c.product_plural} takes labor, paid by the hour, plus ${c.material_name}: ${c.material_qty} ${c.material_unit} per ${c.product}.`,
      `The first hour of labor makes ${c.base_productivity} ${c.product_plural}. Each extra hour makes fewer than the one before (your kitchen gets crowded), so every extra ${c.product} costs more than the last.`,
      'You pay rent every round no matter what. You save the cost of equipment and utilities if you sit a round out.',
      'The wage, the price of ingredients and the fixed costs are different in every attempt. You see them when you start.',
    ];
  }
  return [
    `Making ${c.product_plural} takes labor at ${money2(c.wage)} per hour, plus ${c.material_name}: ${c.material_qty} ${c.material_unit} per ${c.product} at ${money2(c.material_price)} per ${c.material_unit}.`,
    `The first hour of labor makes ${c.base_productivity} ${c.product_plural}. Each extra hour makes fewer than the one before (your kitchen gets crowded), so every extra ${c.product} costs more than the last.`,
    `Rent is ${money2(rentOf(c))} per round no matter what. Equipment and utilities cost ${money2(equipmentOf(c))} per round, which you save if you sit a round out.`,
  ];
}

// Plain definitions of the terms an assignment uses
const soloTerms = (c) => [
  `Profit is what you earn from sales minus all your costs.`,
  `Marginal cost is what one more ${c.product} costs you to make. Marginal revenue is what one more ${c.product} adds to your sales.`,
  'Sitting out means closing for the round. You make and sell nothing, and you still pay the rent.',
];

/** The commons as an assignment: computer players, no chat, no clock */
function lakeRulesSelf(c, n) {
  const others = n === 2 ? 'one computer player, who is not a classmate' : `${n - 1} computer players. They are not classmates`;
  if (c.variant === 'simple') {
    const pool = c.pool_per_member * n;
    return [
      `Your group is you and ${others}. Each round your group shares a pool worth ${money2(pool)}.`,
      'Everyone chooses Extract or Wait at the same time.',
      `If everyone waits, the pool grows to ${money2(pool * c.multiplier)} and is split equally: ${money2(pool * c.multiplier / n)} each.`,
      `If anyone extracts, the players who extracted split the ${money2(pool)}, and those who waited get nothing.`,
      `The same group plays ${c.rounds} rounds. You find out how the computer players were programmed after the game.`,
    ];
  }
  const cap = c.fish_per_member * n;
  return [
    `You share a lake with ${others}. The lake holds up to ${cap} fish and starts full.`,
    `Each season, everyone chooses how many fish to catch, from 0 to ${c.max_catch}. Each fish earns you ${money2(c.fish_price)}.`,
    `The fish left in the lake ${c.growth === 2 ? 'double' : `multiply by ${c.growth}`} before the next season, up to ${cap}. A table shows what happens to the lake. If the lake is emptied, the fishing game ends.`,
    'If your group asks for more fish than the lake has, the fish are shared in proportion to what each player asked for.',
    `${c.min_seasons === c.max_seasons ? `A fishing game lasts ${c.min_seasons} seasons.` : `A fishing game lasts between ${c.min_seasons} and ${c.max_seasons} seasons. You are not told which season is the last.`}${c.matches > 1 ? ` There are ${c.matches} fishing games. Each starts with a full lake, and the computer players may play differently.` : ''}`,
    'You find out how the computer players were programmed after the game.',
  ];
}

const rivalLines = (gameType, c) => [
  `Your ${rivalCount(gameType)} rivals are computer players, not classmates. They have the same costs as you, and they set their prices at the same time as you.`,
  `The number of buyers changes every round, and so does how much they care about price. A table shows how many customers each price would bring if your rivals kept last round's prices. They may not.`,
];

export const GAME_INFO = {
  competitive: {
    short: 'Many firms sell an identical product. Each round you post a price and choose how much to produce.',
    rules: (c) => [
      `You run one of many ${c.business === 'bakery' ? 'bakeries' : c.business + 's'} in town, all selling the same ${c.product}.`,
      `Each round choose a price and how many ${c.product_plural} to make. You pay for everything you make, sold or not.`,
      ...(c.market_rule === 'cheapest' ? ['Buyers go to the cheapest sellers first. When those sell out, the remaining buyers move to the next cheapest.'] : [
        c.price_range > 0
          ? `The market price changes from round to round (around ${money2c(fixedMarketPrice(c))} per ${c.product}). You see this round's price before you decide. Your firm is too small to change it: you are a price taker.`
          : `The market price is ${money2c(fixedMarketPrice(c))} per ${c.product}. Your firm is too small to change it: you are a price taker.`,
        `If your price is at or below the market price, you sell everything you make, at your own price. Pricing below it just gives money away.`,
        'If your price is above the market price, buyers go elsewhere and you sell only a small share, less the further above you are.',
      ]),
      ...productionLines(c),
      ...(c.pace === 'self' ? soloTerms(c) : []),
    ],
  },
  monopolistic: {
    short: 'Many firms with slightly different products. Set price and quantity, and spend on branding to win loyal customers.',
    rules: (c) => [
      `You run one of many ${c.business === 'bakery' ? 'bakerie' : c.business}s in town. Each makes its own slightly different ${c.product}.`,
      ...(c.pace === 'self' ? rivalLines('monopolistic', c) : []),
      `Each round choose a price, how many ${c.product_plural} to make, and how much to spend on branding.`,
      'Lower prices attract more customers. Customers who cannot buy from you because you ran out are lost.',
      'Branding costs money now but builds a brand: customers like your product more and care less about price. Brand strength fades by about a third each round unless you keep investing.',
      ...productionLines(c),
      ...(c.pace === 'self' ? ['Your brand is worth nothing after the last round.', ...soloTerms(c)] : []),
    ],
  },
  oligopoly: {
    short: 'A handful of firms with slightly different products compete on price. You produce exactly what customers buy.',
    rules: (c) => [
      `Your ${c.business} competes with a few rivals selling similar ${c.product_plural}.`,
      ...(c.pace === 'self' ? rivalLines('oligopoly', c) : []),
      `Each round you choose only a price. You make exactly as many ${c.product_plural} as customers order.`,
      `If you charge more than your rivals you still sell some, just fewer.${c.pace === 'self' ? '' : ' Demand also moves a little at random each round.'}`,
      ...productionLines(c),
      ...(c.pace === 'self' ? soloTerms(c) : ['Talking to other teams about prices is not allowed.']),
    ],
  },
  monopoly: {
    short: 'You are the only seller. You see the demand curve and choose price and quantity.',
    rules: (c) => [
      `You run the only ${c.business} in town, so the whole demand curve is yours.`,
      ...(c.pace === 'self' ? [
        `What buyers want changes every round. A table shows the highest price at which you can sell each number of ${c.product_plural}. To sell more, you have to charge less.`,
      ] : [`Buyers want fewer ${c.product_plural} when you charge more. (As an equation: Q = ${c.demand_a} − ${c.demand_b} × P.) During the game, a table shows the highest price at which you can sell each number of ${c.product_plural}.`]),
      `Each round choose a price and how many ${c.product_plural} to make. You sell the smaller of what you make and what buyers want at your price.`,
      ...productionLines(c),
      ...(c.pace === 'self' ? soloTerms(c) : []),
    ],
  },
  pd_live: {
    short: 'You are paired with an anonymous classmate and choose to cooperate or defect, round after round.',
    shortSelf: 'You choose to cooperate or defect, round after round, with one computer partner after another.',
    rules: (c) => c.pace === 'self' ? [
      `Your partners are ${c.matches === 1 ? 'one computer player, not a classmate' : `${c.matches} computer players, not classmates. You play one match with each`}.`,
      'Each round you both choose Cooperate or Defect at the same time.',
      `Both cooperate: ${c.payoff_R} points each. Both defect: ${c.payoff_P} each. If one defects and the other cooperates, the defector gets ${c.payoff_T} and the cooperator ${c.payoff_S}.`,
      c.min_rounds === c.max_rounds ? `A match lasts ${c.min_rounds} rounds.` : `A match lasts between ${c.min_rounds} and ${c.max_rounds} rounds. You are not told which round is the last.`,
      'Each partner is programmed to play in its own way. Some react to what you do. You find out how they were programmed after the game.',
    ] : [
      'You are paired with a classmate. Neither of you knows who the other is.',
      'Each round you both choose Cooperate or Defect at the same time.',
      `Both cooperate: ${c.payoff_R} each. Both defect: ${c.payoff_P} each. If one defects and the other cooperates, the defector gets ${c.payoff_T} and the cooperator ${c.payoff_S}.`,
      `A match lasts between ${c.min_rounds} and ${c.max_rounds} rounds. Nobody knows which round is the last. Then you get a new partner (${c.matches} matches in total).`,
    ],
  },
  pd_tournament: {
    short: "Describe a prisoner's dilemma strategy in plain English, test it, and enter it in a round-robin tournament.",
    rules: (c) => [
      `${c.team_mode === 'teams' ? 'With your team, describe' : 'Describe'} a strategy in plain English. An AI translator turns it into something the computer can play.`,
      'Check the AI\'s plain-English explanation and the practice matches to make sure it does exactly what you meant.',
      `In the tournament every strategy plays every other strategy. Each match lasts ${c.min_rounds}–${c.max_rounds} rounds and strategies cannot know which round is last.`,
      `Payoffs per round: both cooperate ${c.payoff_R} each, both defect ${c.payoff_P} each, defect vs cooperate ${c.payoff_T} vs ${c.payoff_S}.`,
    ],
  },
  public_goods: {
    short: 'In anonymous groups, decide how much of your tokens to put into a shared pot that benefits everyone.',
    shortSelf: 'You and a few computer players decide how many tokens to put into a shared pot that benefits everyone.',
    rules: (c) => c.pace === 'self' ? [
      `Your group is you and ${c.group_size === 2 ? 'one computer player, who is not a classmate' : `${c.group_size - 1} computer players. They are not classmates`}. The group stays the same all game.`,
      `Each round everyone gets ${c.endowment} tokens and decides how many to put into the group's pot. You keep the rest.`,
      `Everyone in the group, including you, earns ${c.mpcr} tokens for every token in the pot, no matter who put it there. A table shows what you would earn.`,
      ...(c.rounds_punish > 0 ? [
        c.rounds_no_punish > 0 ? `The game has two parts. In Part 1 (${c.rounds_no_punish} rounds) you only choose how much to put in.` : 'Each round has two steps.',
        `${c.rounds_no_punish > 0 ? `In Part 2 (${c.rounds_punish} rounds) there is a second step.` : ''} After everyone has put tokens in, you see what each player put in and can give deduction points. Each point costs you ${c.punish_cost} and takes ${c.punish_impact} from that player. The computer players can give points too.`.trim(),
      ] : []),
      'You find out how the computer players were programmed after the game.',
    ] : [
      `Each round you get ${c.endowment} tokens and decide how many to put into your group's pot. You keep the rest.`,
      `Everyone in your group, including you, earns ${c.mpcr} tokens for every token in the pot.`,
      c.matching === 'partners' ? 'Your group stays the same all game.' : 'Groups are reshuffled every round.',
      c.rounds_punish > 0
        ? `In the last ${c.rounds_punish} rounds you see what each groupmate put in and can assign deduction points: each point costs you ${c.punish_cost} and costs them ${c.punish_impact}.`
        : 'Contributions are anonymous.',
    ],
  },
  ultimatum: {
    short: 'Split a pot of money with an anonymous partner. In the ultimatum version they can reject your offer.',
    shortSelf: 'Decide how to split a pot of money with a classmate. After the due date, classmates are matched at random.',
    rules: (c) => c.pace === 'self' ? [
      `You split $${c.pie} with classmates. There are no computer players. Nobody in the class learns who they were matched with, but your instructor can see it.`,
      ...(c.variant === 'dictator' ? [
        `You make one choice: how much of the $${c.pie} you give to a classmate. You keep the rest. The other person has no say.`,
        'After the due date, everyone is matched at random. One classmate gets what you gave, and you get what another classmate gave.',
      ] : [
        `You make two choices. First, your offer: how much of the $${c.pie} you would give a classmate. You would keep the rest.`,
        'Second, the smallest offer you would accept from someone else.',
        'After the due date, everyone is matched at random. Your offer goes to one classmate, and you get an offer from another.',
        'If an offer is at least the smallest one the other person accepts, the money is split that way. If it is smaller, both of you get $0 from that split.',
      ]),
      'You can change your answer until the due date. This is a made-up situation: no real money is paid.',
    ] : c.variant === 'dictator' ? [
      `Each round you are paired at random. One of you, the proposer, splits $${c.pie}.`,
      'The other person simply receives whatever the proposer offers.',
      'Roles are assigned at random each round. Partners are anonymous.',
    ] : [
      `Each round you are paired at random. The proposer offers part of $${c.pie} to the responder.`,
      'If the responder accepts, both get the proposed split. If they reject, both get nothing.',
      'Roles are assigned at random each round. Partners are anonymous.',
    ],
  },
  commons: {
    short: 'Share a fishing lake with two anonymous classmates. Catch fish now, or leave some so the lake refills.',
    shortSelf: 'Share a fishing lake with computer players. Catch fish now, or leave some so the lake refills.',
    rules: (c) => {
      const n = c.group_size;
      if (c.pace === 'self') return lakeRulesSelf(c, n);
      const who = c.variant === 'simple' ? 'Player' : 'Fisher';
      const chat = c.chat === 'off' ? [] : [
        `${c.chat === 'later' ? 'Later in the game, before' : 'Before'} each decision you get ${c.chat_seconds ? `${c.chat_seconds} seconds` : 'time'} to message your group. Names are hidden: you appear as ${who} A, B or C. Your instructor can see who wrote what.`,
      ];
      if (c.variant === 'simple') {
        const pool = c.pool_per_member * n;
        return [
          `You are in a random group of ${n}. Your group shares a pool worth ${money2(pool)}.`,
          `Each round, everyone chooses Extract or Wait at the same time.`,
          `If everyone waits, the pool grows to ${money2(pool * c.multiplier)} and is split equally: ${money2(pool * c.multiplier / n)} each.`,
          `If anyone extracts, the people who extracted split the ${money2(pool)} pool and those who waited get nothing.`,
          c.matching === 'partners' ? `Your group stays the same for all ${c.rounds} rounds.` : `You get a new random group every round (${c.rounds} rounds).`,
          ...chat,
          'If you do not choose in time, you wait.',
        ];
      }
      const cap = c.fish_per_member * n;
      return [
        `You fish a lake with ${n - 1} other people (groups of ${n}). The lake holds up to ${cap} fish and starts full.`,
        `Each season, everyone chooses how many fish to catch, from 0 to ${c.max_catch}. Each fish earns you ${money2(c.fish_price)}.`,
        `The fish left in the lake ${c.growth === 2 ? 'double' : `multiply by ${c.growth}`} before the next season, up to ${cap}. If the lake is emptied, it never recovers.`,
        'If your group asks for more fish than the lake has, the fish are shared in proportion to what each person asked for.',
        `A fishing game lasts between ${c.min_seasons} and ${c.max_seasons} seasons. Nobody knows which season is the last.${c.matches > 1 ? ` Then the lakes are restocked and groups are reshuffled (${c.matches} fishing games in all).` : ''}`,
        c.matching === 'partners' ? 'Your group and lake stay the same for the whole fishing game.' : 'Every season you are sent to a random lake with different people.',
        ...chat,
        'If you do not choose in time, your catch from last season is repeated (0 in your first season).',
      ];
    },
  },
  costs: {
    short: 'Sort a firm\'s bills, build its cost table step by step, and work out its supply curve.',
    rules: (c) => [
      `${c.team_mode === 'teams' ? 'Your team runs' : 'You run'} ${a_an(c.business)} ${c.business} in a competitive market: you take the price as given and sell every ${c.product} you make at that price.`,
      `Your job: decide how many ${c.worker_plural} to hire, and so how many ${c.product_plural} to make, at each possible price from ${money2(c.price_list[0])} to ${money2(c.price_list[c.price_list.length - 1])}. That list is your supply schedule.`,
      `You get your ${c.business}'s bills for one ${c.period} and a production table. ${c.level === 'easy' ? 'Each bill is either a fixed or a variable cost.' : 'Some bills matter for that decision and some don\'t.'} A five-step worksheet walks you through it${c.checks === 'on' ? ', and you can check each step' : ''}. Every table can be copied into Excel, and you can paste numbers back in from Excel.`,
      ...(c.team_mode === 'teams' ? ['Anyone on your team can type in the worksheet. Changes are saved for the whole team.'] : []),
      'Scoring: at each price, how close your profit comes to the best possible (0% = the worst choice at that price, 100% = the best). Your score is the average over all prices.',
      c.pace === 'self'
        ? (c.attempts === 'one' ? 'Work at your own pace; your work saves as you go. When you are done, submit once to be scored.'
          : c.attempts === 'set' ? `Work at your own pace; your work saves as you go. You can submit up to ${c.attempts_n} times, and your best score counts.`
          : 'Work at your own pace; your work saves as you go. Submit to see your score, then improve and submit again as often as you like: your best score counts.')
        : c.round_seconds ? `You have ${Math.round(c.round_seconds / 60)} minutes.` : 'Your instructor ends the game when time is up.',
    ],
  },
};

/** One line about the game, for the way it is played. */
export const gameShort = (gameType, c) => (c?.pace === 'self' && GAME_INFO[gameType].shortSelf) || GAME_INFO[gameType].short;

const money2 = (v) => { const n = Number(v); return `$${n.toLocaleString(undefined, Number.isInteger(n) ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`; };
const money2c = (v) => `$${(Math.round(Number(v) * 100) / 100).toFixed(2)}`;
const pctTxt = (v) => `${Math.round(Number(v) * 100)}%`;

// ---------------------------------------------------------------------------
// Settings shown on the "new game" form

const S = (key, label, type, help, extra = {}) => ({ key, label, type, help, ...extra });
const teamSettings = [
  S('team_mode', 'Play as', 'select', 'Teams share one firm; a rotating captain submits each round.', { options: [['individual', 'Individuals'], ['teams', 'Teams']] }),
  S('team_size', 'Max team size', 'number', 'Students create, join and name their own teams.', { min: 1, max: 8, step: 1, showIf: (c) => c.team_mode === 'teams' }),
];
// Assignment settings, shown for every game that can be one
const live = (c) => c.pace !== 'self';
const self = (c) => c.pace === 'self';
const onlyLive = (list) => list.map((s) => ({ ...s, showIf: (c) => live(c) && (!s.showIf || s.showIf(c)) }));
const pace = (help) => S('pace', 'How it runs', 'select', help, { options: [['live', 'Live in class'], ['self', 'Assignment: any time, on their own']] });
const attemptSettings = [
  S('attempts', 'Attempts', 'select', 'The best score counts. Students see the best answers after each attempt; the next attempt has new numbers.',
    { options: [['one', 'One'], ['set', 'A set number'], ['unlimited', 'Unlimited']], showIf: self }),
  S('attempts_n', 'How many attempts', 'number', '', { min: 2, max: 50, step: 1, showIf: (c) => self(c) && c.attempts === 'set' }),
];
/** Questions to suggest when an instructor turns reflection on. */
export const SUGGESTED_QUESTIONS = {
  monopoly: ['How did you choose your price?', 'Why is the best price not the highest price?'],
  competitive: ['When did it make sense to produce at a loss?', 'When did it make sense to sit out?'],
  oligopoly: ["How did your rivals' prices affect the price you chose?", 'What would happen to profits if every firm charged more? Why is that hard to keep up?'],
  monopolistic: ['How did you decide how much to spend on branding?', 'When does it stop making sense to invest in your brand, and why?'],
  pd_tournament: ['What did you expect other strategies to do, and how did yours respond?'],
  costs: ['Which costs did not matter when you decided whether to open, and why?'],
  pd_live: ['How did you decide when to cooperate and when to defect? Did it change from partner to partner?', 'Why can two people who both want to earn more end up both defecting?'],
  public_goods: ['How did you decide how many tokens to put in?', 'What changed once players could take tokens away from each other, and why?'],
  commons: ['How did you decide how much to take?', 'Why do people use up a shared resource even when everyone would gain by saving it? What could stop that?'],
  ultimatum: ['How did you choose your offer?', 'Why might someone turn down an offer that would leave them with more money than nothing?'],
};
function reflectionSettings(when) {
  const on = (c) => when(c) && c.reflect === true;
  return [
    S('reflect', 'Ask questions after the game', 'bool', 'One to three short written answers. You read them and give points; they are not graded automatically.', { showIf: when }),
    ...[1, 2, 3].map((n) => S(`reflection_q${n}`, `Question ${n}${n === 1 ? '' : ' (optional)'}`, 'text', '', { maxlength: 300, wide: true, showIf: on })),
    S('reflection_min', 'Shortest answer, in words', 'number', '0 = no minimum.', { min: 0, max: 500, step: 1, showIf: on }),
  ];
}
const soloSettings = [
  pace('Assignment: it opens as soon as you create it. Each student plays alone, at their own pace, with no timer.'),
  S('rounds', 'Rounds', 'number', 'Scored rounds, from 3 to 30.', { min: 3, max: 30, step: 1, showIf: self }),
  ...attemptSettings,
  S('grade_by', 'Grade by', 'select', 'Performance: how close profit is to the best possible. Completion: finishing every round earns 100.',
    { options: [['performance', 'Performance'], ['completion', 'Completion']], showIf: self }),
  S('scenarios', 'Different scenarios', 'number', 'Sets of numbers. Each student gets them in a different order, one per attempt, so classmates rarely have the same one. 1 = everyone gets the same numbers.', { min: 1, max: 50, step: 1, showIf: self }),
  S('cost_change', 'Costs differ between scenarios by up to ±%', 'number', 'Wage, raw material price and fixed cost. This is what makes the best answers different, so keep it above 0.', { min: 0, max: 50, step: 5, showIf: self }),
  S('practice', 'Practice round first (not scored)', 'bool', '', { showIf: self }),
  ...reflectionSettings(self),
];
// Strategy games with computer partners: always graded by completion, plus the written answers
const partnerSettings = [
  pace('Assignment: it opens as soon as you create it. Each student plays alone with computer players, at their own pace, with no timer and no chat.'),
  { ...attemptSettings[0], help: 'After each attempt students see how their partners were programmed. The next attempt has new partners.' }, attemptSettings[1],
  S('practice', 'Practice round first', 'bool', '', { showIf: self }),
  S('scenarios', 'Different sets of partners', 'number', 'Each student gets them in a different order, one per attempt, so classmates rarely have the same partners. 1 = everyone gets the same ones.', { min: 1, max: 50, step: 1, showIf: self }),
  ...reflectionSettings(self),
];
const marketTiming = [
  S('rounds', 'Rounds', 'number', '', { min: 1, max: 50, step: 1 }),
  S('round_seconds', 'Seconds per round', 'number', '0 = no timer (you end each round).', { min: 0, max: 1800, step: 15 }),
  S('auto_advance', 'End round early when everyone has submitted', 'bool', ''),
  S('missed', 'If a firm misses the deadline', 'select', '', { options: [['sit_out', 'It sits the round out'], ['keep_last', 'It keeps its last decision']] }),
];
const costs = [
  S('difficulty', 'Difficulty', 'select', 'Hard: students see only input prices and the production table, and build their own cost table on a worksheet.',
    { options: [['normal', 'Normal: show the full cost table'], ['hard', 'Hard: students work out costs themselves']] }),
  S('story', 'Business', 'select', 'Fills in the names below; you can edit them.', { options: [['bakery', 'Bakery (loaves)'], ['pizza', 'Pizzeria (pizzas)'], ['coffee', 'Coffee cart (cups)']] }),
  S('business', 'Business name', 'text', ''), S('product', 'Product (one)', 'text', ''), S('product_plural', 'Product (many)', 'text', ''),
  S('material_name', 'Raw material', 'text', ''), S('material_unit', 'Raw material unit', 'text', ''),
  S('material_qty', 'Raw material per unit of product', 'number', '', { min: 0, step: 0.05 }),
  S('material_price', 'Price per unit of raw material ($)', 'number', '', { min: 0, step: 0.05 }),
  S('wage', 'Wage per labor hour ($)', 'number', '', { min: 0, step: 0.5 }),
  S('base_productivity', 'Output from the first hour of labor', 'number', '', { min: 0.1, step: 0.5 }),
  S('productivity_half', 'Output level where an extra hour adds half as much', 'number', 'Smaller = productivity falls faster = steeper marginal cost.', { min: 1, step: 1 }),
  S('fixed_cost', 'Fixed cost per round ($): rent + equipment', 'number', '', { min: 0, step: 10 }),
  S('avoidable_share', 'Share of fixed cost that is equipment & utilities', 'number', '0 to 1. Saved by sitting a round out; the rest is rent.', { min: 0, max: 1, step: 0.05 }),
];
const display = [
  S('leaderboard', 'Leaderboard', 'select', '', { options: [['live', 'Show after every round'], ['end', 'Show at the end'], ['never', 'Never show students']] }),
  S('show_prices', "Show everyone's prices after each round", 'bool', ''),
  S('reveal_at_end', "Reveal everyone's decisions when the game ends", 'bool', ''),
];

const std = (c) => c.level !== 'easy';
const costSettings = [
  S('pace', 'How it runs', 'select', 'Self-paced: opens as soon as you create it (no Start button). Students join any time, work on their own and submit to be scored. You close it when you are done.',
    { options: [['live', 'Live in class: you start and end it'], ['self', 'Self-paced: assignment or practice']] }),
  S('attempts', 'Submissions', 'select', 'One: students see the full answer after submitting. Unlimited: they see which prices they got right and can try again; their best score counts and the answer key appears when you close the game.',
    { options: [['unlimited', 'Unlimited (practice)'], ['one', 'One (assignment)'], ['set', 'A set number']], showIf: self }),
  S('attempts_n', 'How many submissions', 'number', '', { min: 2, max: 50, step: 1, showIf: (c) => self(c) && c.attempts === 'set' }),
  S('level', 'Version', 'select', 'Easy: only rent and insurance (fixed) and workers and ingredients (variable). Standard adds costs already paid, a lease you can pause, and income you give up by opening.',
    { options: [['standard', 'Standard'], ['easy', 'Easy: only fixed and variable costs']] }),
  S('team_mode', 'Play as', 'select', 'Anyone on a team can edit the shared worksheet.', { options: [['teams', 'Teams'], ['individual', 'Individuals']], showIf: live }),
  S('team_size', 'Max team size', 'number', 'Students create, join and name their own teams.', { min: 1, max: 8, step: 1, showIf: (c) => live(c) && c.team_mode === 'teams' }),
  S('round_seconds', 'Time limit (seconds)', 'number', '0 = no timer: you end the game. 1800 = 30 minutes.', { min: 0, max: 7200, step: 60, showIf: live }),
  S('checks', 'Worksheet checking', 'select', 'Teams can check each step as they go. Only the supply schedule is scored.', { options: [['on', 'On: teams can check each step'], ['off', 'Off: no checking']] }),
  S('show_answers', 'Show the answer key when the game ends', 'bool', ''),
  S('story', 'Business', 'select', 'Fills in the names below; you can edit them.', { options: [['bakery', 'Bakery (loaves, bakers)'], ['pizza', 'Pizzeria (pizzas, cooks)'], ['coffee', 'Coffee cart (cups, baristas)']] }),
  S('business', 'Business name', 'text', ''), S('product', 'Product (one)', 'text', ''), S('product_plural', 'Product (many)', 'text', ''),
  S('worker', 'Worker (one)', 'text', ''), S('worker_plural', 'Worker (many)', 'text', ''), S('period', 'Time period', 'text', 'The bills are for one of these (day, week…).'),
  S('output', 'Total output with 1, 2, 3… workers', 'text', 'Comma-separated, one number per extra worker. The default rises fast, then slowly (diminishing marginal product).', { maxlength: 120 }),
  S('wage', 'Pay per worker per period ($)', 'number', '', { min: 0, step: 5 }),
  S('material_name', 'Main ingredient', 'text', ''), S('material_unit', 'Its unit', 'text', ''),
  S('material_qty', 'Amount per unit of product', 'number', '', { min: 0, step: 0.05 }), S('material_price', 'Price per unit of ingredient ($)', 'number', '', { min: 0, step: 0.05 }),
  S('extras_name', 'Other ingredients', 'text', '', { showIf: std }), S('extras_cost', 'Other ingredients per unit ($)', 'number', '', { min: 0, step: 0.05, showIf: std }),
  S('package_name', 'Packaging', 'text', ''), S('package_cost', 'Packaging per unit ($)', 'number', '', { min: 0, step: 0.05 }),
  S('energy_name', 'Energy', 'text', '', { showIf: std }), S('energy_cost', 'Energy per batch ($)', 'number', '', { min: 0, step: 0.05, showIf: std }),
  S('batch_size', 'Units per batch', 'number', 'A partial batch costs as much as a full one.', { min: 1, step: 1, showIf: std }),
  S('rent', 'Rent per period ($)', 'number', 'Paid even when closed.', { min: 0, step: 10 }), S('insurance', 'Insurance per period ($)', 'number', 'Paid even when closed.', { min: 0, step: 5 }),
  S('lease_name', 'Leased equipment', 'text', '', { showIf: std }), S('lease', 'Equipment lease per period ($)', 'number', 'Paid only when open.', { min: 0, step: 5, showIf: std }),
  S('sublet_name', 'Who pays to use the space when closed', 'text', '', { showIf: std }), S('sublet', 'They pay ($ per period)', 'number', 'Income given up by opening (an opportunity cost).', { min: 0, step: 5, showIf: std }),
  S('sunk_name', 'Equipment already bought', 'text', '', { showIf: std }), S('sunk_cost', 'Its price ($, sunk)', 'number', '', { min: 0, step: 100, showIf: std }),
  S('ad_cost', 'Prepaid ad ($, sunk)', 'number', '', { min: 0, step: 10, showIf: std }), S('license_cost', 'Yearly license ($, sunk)', 'number', '', { min: 0, step: 10, showIf: std }),
  S('card_fee', 'Card fee (share of sales)', 'number', '0 = no card fee. 0.03 = 3% of every sale.', { min: 0, max: 0.5, step: 0.01, showIf: std }),
  S('prices', 'Prices in the supply schedule', 'text', 'Comma-separated, up to 12.', { maxlength: 80 }),
  S('leaderboard', 'Leaderboard', 'select', '', { options: [['end', 'Show at the end'], ['never', 'Never show students']] }),
];

export const SETTINGS = {
  costs: [...costSettings, ...reflectionSettings(self)],
  competitive: [...soloSettings, ...onlyLive([...teamSettings, ...marketTiming]), ...costs,
    S('demand_a', 'Demand intercept (per firm)', 'number', 'Market demand = number of firms × (a − b × P).', { min: 1, step: 5 }),
    S('demand_b', 'Demand slope (per firm)', 'number', '', { min: 0.1, step: 0.5 }),
    S('market_rule', 'How buyers choose', 'select', 'Fixed market price: firms are price takers, as in the textbook; firms priced above it sell little. Cheapest first: buyers go to the lowest prices, so a firm above the going price can still sell if cheaper firms run out (closer to oligopoly).',
      { options: [['fixed', 'Fixed market price (price takers)'], ['cheapest', 'Cheapest sellers first']], showIf: live }),
    S('market_price', 'Market price ($)', 'number', '0 = the competitive equilibrium for these costs and demand.', { min: 0, step: 0.25, showIf: (c) => self(c) || c.market_rule !== 'cheapest' }),
    S('price_range', 'Price changes each round by up to ±$', 'number', 'Each round gets a random price in this range around the market price. 0 = the same price every round. An assignment also always includes at least one price low enough that sitting out is best.', { min: 0, step: 0.5, showIf: (c) => self(c) || c.market_rule !== 'cheapest' }),
    S('price_step', 'Round prices to the nearest $', 'number', '0.5 gives prices like $7.50, $8.00, $8.50.', { min: 0.05, step: 0.05, showIf: (c) => c.market_rule !== 'cheapest' && Number(c.price_range) > 0 }),
    S('above_market_k', 'How fast sales fall above the market price', 'number', 'Share sold = e^(−k × % above). 30: 2% above sells about 55%, 5% above about 22%, 10% above about 5%.', { min: 1, max: 200, step: 5, showIf: (c) => c.market_rule !== 'cheapest' }),
    S('price_noise', 'Price perception noise', 'number', 'Small random mixing of near-equal prices (0.02 = ±2%).', { min: 0, max: 0.2, step: 0.01, showIf: (c) => live(c) && c.market_rule === 'cheapest' }),
    S('max_price', 'Highest allowed price ($)', 'number', '', { min: 1 }), S('max_quantity', 'Highest allowed quantity', 'number', '', { min: 1 }),
    ...onlyLive(display)],
  monopolistic: [...soloSettings, ...onlyLive([...teamSettings, ...marketTiming]), ...costs,
    S('buyers_per_firm', 'Buyers per firm', 'number', '', { min: 10, step: 10 }),
    S('buyers_change', 'Buyers change between rounds by up to ±%', 'number', 'Students see the number of buyers before they choose. 0 = it never changes.', { min: 0, max: 60, step: 5, showIf: self }),
    S('sensitivity_change', 'Price sensitivity changes between rounds by up to ±%', 'number', 'Moves the best price, so one good price cannot simply be repeated. Students are told, and their table shows it. 0 = it never changes.', { min: 0, max: 40, step: 5, showIf: self }),
    S('appeal', 'Product appeal', 'number', 'Higher = more buyers prefer buying over not buying.', { step: 0.1 }),
    S('price_sensitivity', 'Price sensitivity', 'number', 'Higher = products are closer substitutes.', { min: 0.01, step: 0.05 }),
    S('outside_weight', 'Pull of not buying', 'number', '', { min: 0, step: 0.05 }),
    S('demand_noise', 'Random demand shocks', 'number', '0.1 ≈ ±10% swings per firm per round.', { min: 0, max: 1, step: 0.05, showIf: live }),
    S('brand_decay', 'Brand carried to next round', 'number', '0.7 = 70% of brand strength survives each round.', { min: 0, max: 1, step: 0.05 }),
    S('brand_appeal', 'Brand effect on appeal', 'number', '', { min: 0, step: 0.1 }),
    S('brand_loyalty', 'Brand effect on price sensitivity', 'number', 'Maximum cut in price sensitivity (0.5 = halves it).', { min: 0, max: 0.95, step: 0.05 }),
    S('brand_scale', 'Brand scale ($)', 'number', 'Spending around this level gives half the maximum effect.', { min: 1, step: 10 }),
    S('max_price', 'Highest allowed price ($)', 'number', '', { min: 1 }), S('max_quantity', 'Highest allowed quantity', 'number', '', { min: 1 }),
    S('max_branding', 'Highest branding spend per round ($)', 'number', '', { min: 0 }),
    ...onlyLive(display)],
  oligopoly: [...soloSettings, ...onlyLive([...teamSettings, ...marketTiming]), ...costs,
    S('buyers_per_firm', 'Buyers per firm', 'number', '', { min: 10, step: 10 }),
    S('buyers_change', 'Buyers change between rounds by up to ±%', 'number', 'Students see the number of buyers before they choose. 0 = it never changes.', { min: 0, max: 60, step: 5, showIf: self }),
    S('sensitivity_change', 'Price sensitivity changes between rounds by up to ±%', 'number', 'Moves the best price, so one good price cannot simply be repeated. Students are told, and their table shows it. 0 = it never changes.', { min: 0, max: 40, step: 5, showIf: self }),
    S('appeal', 'Product appeal', 'number', '', { step: 0.1 }),
    S('price_sensitivity', 'Price sensitivity', 'number', 'Higher = products are closer substitutes, so undercutting pays more.', { min: 0.01, step: 0.05 }),
    S('outside_weight', 'Pull of not buying', 'number', '', { min: 0, step: 0.05 }),
    S('demand_noise', 'Random demand shocks', 'number', '0.1 ≈ ±10% swings per firm per round.', { min: 0, max: 1, step: 0.05, showIf: live }),
    S('max_price', 'Highest allowed price ($)', 'number', '', { min: 1 }),
    ...onlyLive(display)],
  monopoly: [...soloSettings, ...onlyLive([...teamSettings, ...marketTiming]), ...costs,
    S('demand_a', 'Demand intercept a', 'number', 'Demand: Q = a − b × P (shown to students).', { min: 1, step: 5 }),
    S('demand_b', 'Demand slope b', 'number', '', { min: 0.1, step: 0.5 }),
    S('demand_a_change', 'Intercept changes between rounds by up to ±%', 'number', 'Each round gets a new demand curve within these limits. 0 = it never changes.', { min: 0, max: 60, step: 5, showIf: self }),
    S('demand_b_change', 'Slope changes between rounds by up to ±%', 'number', '', { min: 0, max: 60, step: 5, showIf: self }),
    S('demand_noise', 'Random demand shocks', 'number', '0 = demand is exactly as shown.', { min: 0, max: 0.5, step: 0.05, showIf: live }),
    S('max_price', 'Highest allowed price ($)', 'number', '', { min: 1, showIf: live }), S('max_quantity', 'Highest allowed quantity', 'number', '', { min: 1, showIf: live }),
    ...onlyLive(display)],
  pd_live: [...partnerSettings, ...onlyLive(teamSettings),
    S('matches', 'Matches (new random partner each)', 'number', '', { min: 1, max: 20, step: 1, showIf: live }),
    S('matches', 'Computer partners (one match with each)', 'number', 'From 1 to 10. They play in different ways; every student meets one that copies them and one that always defects.', { min: 1, max: 10, step: 1, showIf: self }),
    S('min_rounds', 'Shortest match (rounds)', 'number', 'Each match has a hidden random length in this range.', { min: 1, step: 1 }),
    S('max_rounds', 'Longest match (rounds)', 'number', '', { min: 1, step: 1 }),
    ...onlyLive([S('round_seconds', 'Seconds per round', 'number', '0 = no timer.', { min: 0, step: 5 }),
      S('auto_advance', 'End round early when everyone has chosen', 'bool', '')]),
    S('payoff_R', 'Both cooperate (each)', 'number', '', { step: 1 }), S('payoff_P', 'Both defect (each)', 'number', '', { step: 1 }),
    S('payoff_T', 'Defect vs cooperate: defector', 'number', '', { step: 1 }), S('payoff_S', 'Defect vs cooperate: cooperator', 'number', '', { step: 1 }),
    ...onlyLive([S('leaderboard', 'Leaderboard', 'select', '', { options: [['end', 'Show at the end'], ['live', 'Show after every round'], ['never', 'Never show students']] })])],
  pd_tournament: [
    pace('Assignment: strategy writing opens as soon as you create it, and each student enters alone. You run the tournament after the due date.'),
    ...onlyLive(teamSettings),
    S('grade_by', 'Grade by', 'select', 'Completion: 100 for submitting a strategy that runs, 0 for a draft that was never submitted.', { options: [['points', 'Tournament points'], ['completion', 'Completion']] }),
    S('rank_bonus', 'Bonus points for first place', 'number', 'Optional. Shrinks evenly to 0 for last place, and appears in its own column.', { min: 0, max: 100, step: 1, showIf: (c) => c.grade_by === 'completion' }),
    S('min_rounds', 'Shortest match (rounds)', 'number', '', { min: 1, step: 1 }), S('max_rounds', 'Longest match (rounds)', 'number', '', { min: 1, step: 1 }),
    S('repeats', 'Times each pair plays', 'number', 'Each repetition uses a new random match length.', { min: 1, max: 10, step: 1 }),
    S('include_house', 'Add 8 computer strategies as extra entrants', 'bool', 'Classic strategies such as Tit for Tat. Students see them only as Computer 1, Computer 2…; you see the real names.'),
    S('payoff_R', 'Both cooperate (each)', 'number', '', { step: 1 }), S('payoff_P', 'Both defect (each)', 'number', '', { step: 1 }),
    S('payoff_T', 'Defect vs cooperate: defector', 'number', '', { step: 1 }), S('payoff_S', 'Defect vs cooperate: cooperator', 'number', '', { step: 1 }),
    ...reflectionSettings(self)],
  public_goods: [...partnerSettings,
    S('group_size', 'Group size', 'number', 'Leftover students are spread across groups.', { min: 2, max: 10, step: 1, showIf: live }),
    S('group_size', 'Group size, with the student', 'number', 'From 2 to 8. The others are computer players.', { min: 2, max: 8, step: 1, showIf: self }),
    S('matching', 'Groups', 'select', '', { options: [['partners', 'Partners: same group all game'], ['strangers', 'Strangers: reshuffled every round']], showIf: live }),
    S('endowment', 'Tokens per round', 'number', '', { min: 1, step: 1 }),
    S('mpcr', 'Return per token in the pot', 'number', 'Each member earns this × group total. Classic value 0.4 (×1.6 split 4 ways).', { min: 0.05, max: 1, step: 0.05 }),
    S('rounds_no_punish', 'Rounds without punishment', 'number', '', { min: 0, step: 1 }),
    S('rounds_punish', 'Rounds with punishment', 'number', 'Played after the rounds without punishment.', { min: 0, step: 1 }),
    S('contribute_seconds', 'Seconds to contribute', 'number', '', { min: 0, step: 5, showIf: live }),
    S('punish_seconds', 'Seconds to punish', 'number', '', { min: 0, step: 5, showIf: live }),
    S('punish_cost', 'Cost per point to the punisher', 'number', '', { min: 0, step: 0.5 }),
    S('punish_impact', 'Deduction per point received', 'number', '', { min: 0, step: 0.5 }),
    S('max_punish_points', 'Max points a player can assign per round', 'number', '', { min: 0, step: 1 }),
    S('auto_advance', 'End stage early when everyone has decided', 'bool', '', { showIf: live }),
    S('leaderboard', 'Leaderboard', 'select', '', { options: [['end', 'Show at the end'], ['live', 'Show after every round'], ['never', 'Never show students']], showIf: live })],
  ultimatum: [
    pace('Assignment: it opens as soon as you create it. Each student makes one offer. There are no computer players: classmates are matched at random when it closes.'),
    S('variant', 'Version', 'select', 'Run both to compare: the dictator game removes the threat of rejection.', { options: [['ultimatum', 'Ultimatum (responder can reject)'], ['dictator', 'Dictator (no rejection)']] }),
    S('pie', 'Amount to split ($)', 'number', '', { min: 1, step: 1 }),
    ...onlyLive([S('rounds', 'Rounds', 'number', 'New random partner and role each round.', { min: 1, step: 1 }),
      S('offer_seconds', 'Seconds to offer', 'number', '', { min: 0, step: 5 }),
      S('respond_seconds', 'Seconds to respond', 'number', '', { min: 0, step: 5, showIf: (c) => c.variant !== 'dictator' }),
      S('auto_advance', 'End stage early when everyone has decided', 'bool', ''),
      S('leaderboard', 'Leaderboard', 'select', '', { options: [['end', 'Show at the end'], ['live', 'Show after every round'], ['never', 'Never show students']] })]),
    ...reflectionSettings(self)],
  commons: [...partnerSettings,
    S('variant', 'Version', 'select', 'Fishery: the lake regrows from what is left, so overuse builds up over time. Simple: one extract-or-wait choice per round.',
      { options: [['fishery', 'Fishery (choose a catch)'], ['simple', 'Simple (extract or wait)']] }),
    S('group_size', 'Group size', 'number', 'Leftover students are added to some groups.', { min: 2, max: 8, step: 1, showIf: live }),
    S('group_size', 'Group size, with the student', 'number', 'From 2 to 8. The others are computer players.', { min: 2, max: 8, step: 1, showIf: self }),
    S('matching', 'Groups', 'select', '', { options: [['partners', 'Partners: same group throughout'], ['strangers', 'Strangers: new random group every season/round']], showIf: live }),
    S('chat', 'Anonymous group chat before deciding', 'select', 'Students message their group as Fisher A, B, C. You can read every message with names.',
      { options: [['on', 'On every season/round'], ['off', 'Off'], ['later', 'Off in the first half, on in the second (compare)']], showIf: live }),
    S('chat_seconds', 'Seconds to chat', 'number', 'Chat ends early when everyone clicks Ready.', { min: 0, step: 15, showIf: (c) => live(c) && c.chat !== 'off' }),
    S('decide_seconds', 'Seconds to decide', 'number', '0 = no timer.', { min: 0, step: 5, showIf: live }),
    S('matches', 'Fishing games', 'number', 'Each starts with full lakes and new groups. Use 2 with chat "Off in the first half" to compare.', { min: 1, max: 10, step: 1, showIf: (c) => live(c) && c.variant !== 'simple' }),
    S('matches', 'Fishing games', 'number', 'From 1 to 5. Each starts with a full lake and computer players who may play differently.', { min: 1, max: 5, step: 1, showIf: (c) => self(c) && c.variant !== 'simple' }),
    S('min_seasons', 'Shortest fishing game (seasons)', 'number', 'Each fishing game has a hidden random length in this range.', { min: 1, step: 1, showIf: (c) => c.variant !== 'simple' }),
    S('max_seasons', 'Longest fishing game (seasons)', 'number', '', { min: 1, step: 1, showIf: (c) => c.variant !== 'simple' }),
    S('fish_per_member', 'Lake size per group member (fish)', 'number', 'Lake capacity = this × group size (60 for a group of 3).', { min: 1, step: 1, showIf: (c) => c.variant !== 'simple' }),
    S('growth', 'Regrowth: fish left are multiplied by', 'number', '2 = what is left doubles (up to capacity). The most a group can catch every season and keep the lake full is capacity × (1 − 1/regrowth).', { min: 1, max: 5, step: 0.1, showIf: (c) => c.variant !== 'simple' }),
    S('max_catch', 'Most fish one person can catch per season', 'number', '', { min: 1, step: 1, showIf: (c) => c.variant !== 'simple' }),
    S('fish_price', 'Earnings per fish ($)', 'number', '', { min: 0.01, step: 0.25, showIf: (c) => c.variant !== 'simple' }),
    S('rounds', 'Rounds', 'number', '', { min: 1, max: 30, step: 1, showIf: (c) => c.variant === 'simple' }),
    S('pool_per_member', 'Pool per group member ($)', 'number', 'Pool = this × group size ($30 for a group of 3).', { min: 1, step: 1, showIf: (c) => c.variant === 'simple' }),
    S('multiplier', 'If everyone waits, the pool is multiplied by', 'number', '', { min: 1, step: 0.5, showIf: (c) => c.variant === 'simple' }),
    S('auto_advance', 'End stage early when everyone has decided', 'bool', '', { showIf: live }),
    S('leaderboard', 'Leaderboard', 'select', '', { options: [['end', 'Show at the end'], ['live', 'Show after every round'], ['never', 'Never show students']], showIf: live })],
};

export const defaultsFor = (gameType) => ({ ...DEFAULTS[gameType] });

// ---------------------------------------------------------------------------
// Comprehension checks: every answer is computed from this game's settings.

const Q = (q, answer, wrong) => ({ q, answer: String(answer), options: shuffle([String(answer), ...wrong.map(String)]) });
function shuffle(a) { const b = a.slice(); for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; }
const m = (v) => money2(Math.round(v * 100) / 100);
const uniq = (answer, list) => [...new Set(list.map(String))].filter((x) => x !== String(answer)).slice(0, 3);

const whole = (v) => `$${Math.round(v).toLocaleString('en-US')}`;
const cents = (v) => `${v < 0 ? '−' : ''}$${Math.abs(v).toFixed(2)}`;
/**
 * The small table the quick check asks about, so students read their answers instead of calculating them.
 * Returns { note, head, rows } or null (games without costs, and hard mode, where working costs out is the point).
 */
export function quizTable(gameType, cfg) {
  if (cfg?.pace === 'self' && PARTNER_GAMES.includes(gameType)) return partnerQuizTable(gameType, normalizeConfig(gameType, cfg));
  if (!MARKETS.includes(gameType)) return null;
  const c = normalizeConfig(gameType, cfg), hard = c.difficulty === 'hard', mono = gameType === 'monopoly';
  const Units = c.product_plural.charAt(0).toUpperCase() + c.product_plural.slice(1);
  if (c.pace === 'self' && hasRivals(gameType)) {
    // The table students decide from, for a made-up round
    const n = rivalCount(gameType), info = { buyers: Math.round(c.buyers_per_firm * (n + 1)), my_brand: 0, rivals: Array.from({ length: n }, () => ({ price: Math.round(benchmarks(gameType, c, n + 1).nash_price), brand: 0 })) };
    const rows = priceTable(gameType, c, info, 0).slice(3, 8).map((r) => ({ price: cents(r.price), q: r.q, revenue: whole(r.revenue), total: hard ? null : whole(r.total_cost) }));
    return rows.length < 4 ? null : { data: rows, rivals: true, note: "An example, if your rivals charge the same as last round. Your numbers in the game will be different.",
      head: ['Your price', 'Customers', 'Revenue', ...(hard ? [] : ['Total cost'])], rows: rows.map((r) => [r.price, r.q, r.revenue, ...(hard ? [] : [r.total])]) };
  }
  if (hard && !mono) return null;
  const all = roundTable(mono ? 'monopoly' : 'competitive', { ...c, market_price: 0 }).filter((r) => r.q > 0 && (!mono || r.price > 0));
  if (all.length < 4) return null;
  const from = Math.max(0, Math.min(all.length - 5, Math.floor(all.length / 2) - 2));
  const rows = all.slice(from, from + 5).map((r) => ({ q: r.q, price: cents(r.price), total: hard ? null : cents(r.total_cost), mc: hard ? null : cents(r.marginal_cost) }));
  return {
    data: rows, note: costsVary(c) || c.pace === 'self' ? 'An example. Your numbers in the game will be different.' : 'You can see your full cost table during the game.',
    head: [Units, ...(mono ? ['Highest price that sells them'] : []), ...(hard ? [] : ['Total cost', `Marginal cost (one more ${c.product})`])],
    rows: rows.map((r) => [r.q, ...(mono ? [r.price] : []), ...(hard ? [] : [r.total, r.mc])]),
  };
}

function partnerQuizTable(gameType, c) {
  const note = 'You see this table in every round.';
  if (gameType === 'pd_live') {
    const cell = (me, them) => `You ${me}, partner ${them}`;
    return { note, head: ['Points', 'Partner cooperates', 'Partner defects'],
      rows: [['You cooperate', cell(c.payoff_R, c.payoff_R), cell(c.payoff_S, c.payoff_T)], ['You defect', cell(c.payoff_T, c.payoff_S), cell(c.payoff_P, c.payoff_P)]] };
  }
  if (gameType === 'public_goods') {
    const t = potTable(c);
    return { note: 'What you would earn in a round. You see this table in every round.', data: t, head: ['You put in', ...t.others.map((o) => `If the others put in ${o} each`)], rows: t.rows.map((r) => [r.mine, ...r.earn.map(num2)]) };
  }
  if (c.variant === 'simple') return null;
  const cap = c.fish_per_member * c.group_size, t = lakeTable(c, cap, cap);
  return { note: 'What would happen to a full lake. In the game, the table changes with the number of fish.', data: t,
    head: ['If everyone catches', 'Caught in all', 'Left in the lake', 'Fish next season'], rows: t.map((r) => [r.each, r.caught, r.left, r.next]) };
}
/** The quick check for strategy games played alone: nobody on the other side is a classmate, except in the ultimatum game. */
function quizSelf(gameType, c, table) {
  const who = (q, one) => Q(q, one ? 'A computer player' : 'Computer players', ['Classmates I know', 'Classmates whose names are hidden', one ? 'My instructor' : 'Students from another class']);
  if (gameType === 'pd_live') {
    const pts = [c.payoff_R, c.payoff_T, c.payoff_P, c.payoff_S];
    return [
      Q('Look at the table. You cooperate and your partner defects. How many points do you get?', c.payoff_S, uniq(c.payoff_S, [...pts, c.payoff_S + 2])),
      Q('Look at the table. You both defect. How many points do you each get?', c.payoff_P, uniq(c.payoff_P, [...pts, c.payoff_P + 1])),
      who('Who do you play with?', c.matches === 1),
      Q('How long does a match with one partner last?', c.min_rounds === c.max_rounds ? `Exactly ${c.max_rounds} rounds` : `Between ${c.min_rounds} and ${c.max_rounds} rounds, and I am not told when it ends`,
        [c.min_rounds === c.max_rounds ? `Between ${c.min_rounds} and ${c.max_rounds + 5} rounds` : `Exactly ${c.max_rounds} rounds`, 'Until someone defects', 'I choose when to stop'])];
  }
  if (gameType === 'public_goods') {
    const t = table.data, r = t.rows[Math.floor(t.rows.length / 2)], k = Math.min(1, t.others.length - 1);
    return [
      Q(`Look at the table. You put in ${r.mine} tokens and the others put in ${t.others[k]} each. What do you earn?`, num2(r.earn[k]), uniq(num2(r.earn[k]), [...t.rows.map((x) => num2(x.earn[k])).reverse(), ...r.earn.map(num2)])),
      Q('A token you put in the pot earns tokens for whom?', 'Everyone in the group, including me', ['Only me', 'Only the others', 'Only the players who put tokens in']),
      who('Who else is in your group?', c.group_size === 2),
      ...(c.rounds_punish > 0 ? [Q('You give another player 2 deduction points. What happens?', `I lose ${num2(2 * c.punish_cost)} and that player loses ${num2(2 * c.punish_impact)}`,
        [`I lose nothing and that player loses ${num2(2 * c.punish_impact)}`, `We both lose ${num2(2 * c.punish_cost)}`, `I gain ${num2(2 * c.punish_impact)}`])] : [])];
  }
  if (gameType === 'ultimatum') {
    const low = Math.max(0, Math.round(c.pie * 0.3)), mid = Math.min(c.pie, low + 1);
    const when = Q('When do you find out what happened?', 'After the due date, when classmates are matched at random', ['Right after I submit', 'When my instructor tells me', 'Never']);
    if (c.variant === 'dictator') return [Q(`You give $${low} of $${c.pie}. What do you keep?`, `$${c.pie - low}`, uniq(`$${c.pie - low}`, [`$${low}`, `$${c.pie}`, '$0'])),
      Q('Can the other person turn down what you give?', 'No, they get whatever I give', ['Yes, and then both get nothing', 'Yes, and then they get half', 'Only if I give $0']), when];
    return [
      Q(`You offer $${low}. The smallest offer your classmate accepts is $${mid}. What do you both get from this split?`, 'Both get $0', [`I get $${c.pie - low}, they get $${low}`, `I get $${c.pie - mid}, they get $${mid}`, `I get $${c.pie}, they get $0`]),
      Q(`You offer $${mid}. The smallest offer your classmate accepts is $${low}. What do you both get from this split?`, `I get $${c.pie - mid}, they get $${mid}`, [`I get $${c.pie - low}, they get $${low}`, 'Both get $0', `I get $${mid}, they get $${c.pie - mid}`].filter((x) => x !== `I get $${c.pie - mid}, they get $${mid}`)),
      when];
  }
  const who2 = who('Who else is in your group?', c.group_size === 2);
  if (c.variant === 'simple') return [...quizFor('commons', { ...c, pace: 'live', chat: 'off' }), who2];
  const t = table.data, r = t[Math.min(2, t.length - 1)];
  return [
    Q(`Look at the table. If everyone catches ${r.each}, how many fish are in the lake next season?`, r.next, uniq(r.next, [...t.map((x) => x.next).reverse(), r.left, r.caught, r.next + 5])),
    Q('What happens if the lake is emptied?', 'The fishing game ends: there is nothing left to catch', ['It refills to full next season', 'It refills halfway', 'I get the fish anyway']),
    who2,
    Q('How long does a fishing game last?', c.min_seasons === c.max_seasons ? `${c.max_seasons} seasons, unless the lake is emptied` : `Between ${c.min_seasons} and ${c.max_seasons} seasons, and I am not told when it ends`,
      ['Until the lake is half empty', 'Until I stop', 'One season'])];
}

export function quizFor(gameType, cfg) {
  const c = normalizeConfig(gameType, cfg);
  if (c.pace === 'self' && (PARTNER_GAMES.includes(gameType) || gameType === 'ultimatum')) return quizSelf(gameType, c, quizTable(gameType, cfg));
  const shown = quizTable(gameType, cfg), table = shown?.data;
  const sitOut = c.fixed_cost * (1 - c.avoidable_share);
  const others = (key, i) => uniq(table[i][key], table.map((r) => r[key]));
  const mcQ = () => {
    // Read it from the table: only hard mode asks students to work costs out
    if (table && table[0].mc) return Q(`Look at the table. You are making ${table[2].q} ${c.product_plural}. What does one more ${c.product} cost you?`, table[2].mc, uniq(table[2].mc, [table[1].mc, table[3].mc, table[2].total]));
    if (!c.wage) {
      const mc50 = c.mc_intercept + c.mc_slope * 50;
      return Q('What does it cost you to make the 50th unit (its marginal cost)?', m(mc50), uniq(m(mc50), [m(c.mc_intercept), m(variableCost(50, c)), m(mc50 * 2)]));
    }
    const q = Math.round(4 * c.productivity_half);
    const mp = marginalProduct(q, c);
    const mat = c.material_qty * c.material_price;
    const mc = c.wage / mp + mat;
    const mpTxt = Math.round(mp * 100) / 100;
    return Q(`You are making ${q} ${c.product_plural}. One more hour of labor would add ${mpTxt} ${c.product_plural}. Labor costs ${money2(c.wage)} an hour and ${c.material_name} cost ${money2(mat)} per ${c.product}. What does one more ${c.product} cost you?`,
      m(mc), uniq(m(mc), [m(c.wage / mp), m(c.wage), m(c.wage * mp + mat), m(mat)]));
  };
  const sitQ = () => costsVary(c) ? Q('If you sit a round out, what do you still pay that round?', 'Only the rent',
    ['Nothing', 'Rent, equipment and utilities', `Wages and ${c.material_name}`]) : Q(c.wage ? 'If you sit a round out, what do you still pay that round?' : 'If you sit a round out, what do you pay that round?', m(sitOut),
    uniq(m(sitOut), [m(0), m(c.fixed_cost), m(c.fixed_cost * 2)]));
  const mpQ = () => Q(`Why does each extra ${c.product} cost more to make than the last?`, 'Each extra hour of labor adds fewer units than the one before',
    ['The wage goes up every hour', `The price of ${c.material_name} rises as you buy more`, 'Rent goes up when you produce more']);
  const rivalQs = () => (shown?.rivals ? [
    Q(`Look at the table. If your rivals charge the same as last round, how many customers would you get at ${table[1].price}?`, table[1].q, uniq(table[1].q, table.map((r) => r.q))),
    Q('The table assumes your rivals charge the same as last round. What happens if they charge less?', 'You get fewer customers than the table shows',
      ['You get more customers than the table shows', 'Nothing changes', 'Your price drops automatically']),
  ] : []);
  switch (gameType) {
    case 'competitive':
      return [mcQ(),
        c.market_rule === 'cheapest'
          ? Q(`You make 80 ${c.product_plural} but price above what buyers will pay. What happens?`, 'You sell nothing and still pay for all 80',
            ['Unsold units carry over to next round', 'You only pay for the units you sell', 'The game sells them at the market price for you'])
          : Q(`You make 80 ${c.product_plural} and price 10% above the market price. What happens?`, 'You sell only a few and still pay for all 80',
            ['You sell all 80 at your higher price', 'Unsold units carry over to next round', 'You only pay for the units you sell']),
        ...(c.market_rule === 'cheapest' ? [] : [Q('You price below the market price. What happens?', 'You sell everything you made, but at your lower price',
          ['You are paid the market price instead', 'You sell nothing', 'You sell more than you made'])]),
        sitQ(), mpQ()];
    case 'monopolistic':
      return [...(shown?.rivals ? rivalQs() : [mcQ()]),
        Q('What does spending on branding do?', 'Costs money now; builds a brand that makes customers like you more and care less about price, fading over time',
          ['Lowers your marginal cost', 'Guarantees you sell everything you produce', 'Has an effect only in the round you spend it']),
        Q('You produce 50 units but 70 customers want your product. How many do you sell?', '50', ['70', '60', '0'])];
    case 'oligopoly':
      return [
        Q('How many units does your firm produce each round?', 'Exactly as many as customers buy at your price',
          ['A quantity you choose', 'The same as every other firm', 'As many as you can afford']),
        Q('Your price is a bit higher than your rivals\'. What happens?', 'You still sell some, but fewer than they do',
          ['You sell nothing', 'You sell more because you look premium', 'Your price is lowered automatically']),
        ...(shown?.rivals ? rivalQs() : [mcQ()])];
    case 'monopoly': {
      const p = Math.round(c.demand_a / c.demand_b / 2);
      const q = Math.max(0, c.demand_a - c.demand_b * p);
      return [
        ...(table ? [Q(`Look at the table. What is the highest price at which you can sell ${table[1].q} ${c.product_plural}?`, table[1].price, others('price', 1)),
          Q(`You charge ${table[2].price} and make ${table[3].q} ${c.product_plural}. How many do you sell?`, table[2].q, uniq(table[2].q, [table[3].q, table[3].q - table[2].q, table[2].q + table[3].q]))]
          : [Q(`Demand is Q = ${c.demand_a} − ${c.demand_b} × P. At a price of $${p}, how many units can you sell?`, q,
          uniq(q, [c.demand_a, q * 2, Math.round(q / 2), c.demand_a - p]))]),
        Q('You set a price and produce more than buyers want at that price. What happens to the extra units?', 'You pay for them but they go unsold',
          ['They sell at a lower price', 'They carry over to next round', 'You are not charged for them']),
        mcQ()];
    }
    case 'pd_live':
      return [
        Q('You cooperate and your partner defects. How many points do you get?', c.payoff_S, uniq(c.payoff_S, [c.payoff_R, c.payoff_T, c.payoff_P, c.payoff_S + 2])),
        Q('You both defect. How many points do you each get?', c.payoff_P, uniq(c.payoff_P, [c.payoff_R, c.payoff_T, c.payoff_S, c.payoff_P + 1])),
        Q('How long does a match with one partner last?', `Between ${c.min_rounds} and ${c.max_rounds} rounds, and you won't know when it ends`,
          [`Exactly ${c.max_rounds} rounds`, 'Until someone defects', 'You choose when to stop'])];
    case 'pd_tournament':
      return [
        Q('What can your strategy look at when it decides?', 'Its own and its opponent\'s moves so far in the current match',
          ['The opponent\'s name', 'How many rounds are left', 'The opponent\'s program']),
        Q('Both strategies cooperate in a round. How many points does each get?', c.payoff_R, uniq(c.payoff_R, [c.payoff_T, c.payoff_P, c.payoff_S, c.payoff_R + 2])),
        Q('Who will your strategy play against?', 'Every other team\'s strategy', ['Only the computer', 'One random team', 'Itself only'])];
    case 'public_goods': {
      const mine = Math.round(c.endowment / 2);
      const total = mine * Math.max(2, c.group_size);
      const earn = c.endowment - mine + c.mpcr * total;
      const qs = [
        Q(`You put ${mine} of your ${c.endowment} tokens in the pot and the group total (including yours) is ${total}. What do you earn?`,
          num2(earn), uniq(num2(earn), [num2(c.endowment - mine), num2(c.mpcr * total), num2(c.endowment + c.mpcr * total), num2(total)])),
        Q('Who knows how much you put in?', 'Nobody knows it was you', ['Everyone sees your name', 'Only the instructor during the game', 'Your groupmates see your name']),
      ];
      if (c.rounds_punish > 0) {
        qs.push(Q(`You give a groupmate 2 deduction points. What does it cost you and them?`,
          `You lose ${num2(2 * c.punish_cost)}, they lose ${num2(2 * c.punish_impact)}`,
          [`You lose nothing, they lose ${num2(2 * c.punish_impact)}`, `You both lose ${num2(2 * c.punish_cost)}`, `You gain ${num2(2 * c.punish_impact)}`]));
      }
      return qs;
    }
    case 'ultimatum': {
      const offer = Math.max(1, Math.round(c.pie * 0.3));
      if (c.variant === 'dictator') {
        return [
          Q(`As proposer you keep $${c.pie - offer} of $${c.pie}. What does the other person get?`, `$${offer}`, uniq(`$${offer}`, [`$0`, `$${c.pie}`, `$${c.pie - offer}`])),
          Q('Can the other person reject your offer?', 'No, they receive whatever you give', ['Yes, and then both get nothing', 'Yes, and then they get half', 'Only in the last round'])];
      }
      return [
        Q(`The proposer offers $${offer} of $${c.pie} and the responder rejects. What do they get?`, 'Both get $0',
          [`Proposer $${c.pie - offer}, responder $0`, `Both get $${c.pie / 2}`, `Proposer $${c.pie}, responder $0`]),
        Q(`The responder accepts an offer of $${offer}. What does the proposer get?`, `$${c.pie - offer}`, uniq(`$${c.pie - offer}`, [`$${offer}`, `$${c.pie}`, `$0`])),
        Q('Who is your partner?', 'A random, anonymous classmate, new each round', ['Your best friend', 'The same person all game', 'The instructor'])];
    }
    case 'commons': {
      const n = c.group_size;
      const anon = Q('Who can see that a chat message came from you?', `Only the instructor; classmates see a letter like ${c.variant === 'simple' ? 'Player' : 'Fisher'} B`,
        ['Everyone in the class', 'Your group sees your name', 'Nobody, not even the instructor']);
      if (c.variant === 'simple') {
        const pool = c.pool_per_member * n;
        return [
          Q('Everyone in your group waits. What do you get?', money2(pool * c.multiplier / n), uniq(money2(pool * c.multiplier / n), [money2(pool / n), money2(pool), money2(0)])),
          Q('You wait, but one groupmate extracts. What do you get?', money2(0), uniq(money2(0), [money2(pool / n), money2(pool * c.multiplier / n), money2(pool / 2)])),
          Q('You extract and everyone else waits. What do you get?', money2(pool), uniq(money2(pool), [money2(pool / n), money2(pool * c.multiplier / n), money2(0)])),
          ...(c.chat === 'off' ? [] : [anon]),
        ];
      }
      const cap = c.fish_per_member * n;
      const take = Math.round(cap / 2);
      const left = cap - take;
      const nextS = Math.min(cap, Math.floor(left * c.growth));
      const each = Math.max(1, Math.round(take / n));
      return [
        Q(`The lake has ${cap} fish and your group catches ${take} in total. How many fish are in the lake next season?`, nextS,
          uniq(nextS, [left, cap - each, Math.min(cap, left + take), Math.floor(left * c.growth) + 10])),
        Q(`You catch ${each} fish. What do you earn this season?`, money2(each * c.fish_price), uniq(money2(each * c.fish_price), [money2(take * c.fish_price), money2(0), money2(cap * c.fish_price / n)])),
        Q('How long does a fishing game last?', `Between ${c.min_seasons} and ${c.max_seasons} seasons, and you won't know when it ends`,
          [`Exactly ${c.max_seasons} seasons`, 'Until the lake is half empty', 'Until the instructor says stop']),
        Q('What happens if the lake is emptied?', 'It stays empty: nobody can catch anything for the rest of that fishing game',
          ['It refills to full next season', 'It refills halfway', 'You get the fish anyway']),
        ...(c.chat === 'off' ? [] : [anon]),
      ];
    }
    case 'costs': {
      const m = costsModel(c);
      const w = Math.min(5, m.maxWorkers), p = c.price_list[Math.min(3, c.price_list.length - 1)];
      return [
        Q(`Your supply schedule says ${w} ${c.worker_plural} at ${money2(p)}. What does that mean?`,
          `If the price is ${money2(p)}, you hire ${w} ${c.worker_plural} and make ${m.rows[w].q} ${c.product_plural}`,
          [`You charge ${money2(p)} per ${c.worker}`, `You make ${w} ${c.product_plural} at ${money2(p)} each`, `You pay each ${c.worker} ${money2(p)}`]),
        Q('How is your score worked out?', 'At every price, by how close your profit comes to the best possible',
          ['By your profit at one random price', 'By how many worksheet cells are right', 'By how fast you finish']),
        Q(`How many ${c.product_plural} can you sell at the market price?`, `Every ${c.product} you make`,
          [`Only as many as you have ${c.worker_plural}`, 'Half of what you make', 'It depends on the other teams']),
      ];
    }
    default: return [];
  }
}
const num2 = (v) => String(Math.round(v * 100) / 100);
