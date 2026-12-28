// ============================================================
// ТАРИФЫ AIVO SCAN — одно место для цен.
// Используется страницей оплаты (buy.html) и админкой (admin.html).
// price: сомы, столько клиент переводит. usd: доллары, крупная цена на сайте (курс 87,45 на 24.12.2026).
// Меняете цену: поправьте оба числа и цены на главной (index.html, раздел «Цены»).
// Сервер оплаты Finik держит свою копию цен (aivo-scan-pay: node sync_plans.mjs и выкладка).
// Пока копия старая, страница оплаты сама переходит на перевод по QR.
// Поменять цену = поменять число здесь. Ключи (shop_month и т. д.) не менять:
// они записаны в заявках.
// ============================================================
window.AIVO_PLANS = {
  shop_month: { group: 'shop', title: 'Цех · месяц', short: 'Месяц', price: 2500, usd: 29, months: 1, devices: 5 },
  shop_year:  { group: 'shop', title: 'Цех · год',   short: 'Год',   price: 20000, usd: 229, months: 12, devices: 5 },
  solo_month: { group: 'solo', title: 'Сборщик · месяц', short: 'Месяц', price: 800, usd: 9, months: 1, devices: 2 },
  solo_year:  { group: 'solo', title: 'Сборщик · год',   short: 'Год',   price: 6500, usd: 75, months: 12, devices: 2 },
  // По ссылке: crew = сколько человек открывают один проект по ссылке (кроме самого владельца аккаунта)
  link2_month:  { group: 'link2',  title: 'Сборщик по ссылке · месяц',     short: 'Месяц', price: 1200, usd: 14,  months: 1,  devices: 2, crew: 2 },
  link2_year:   { group: 'link2',  title: 'Сборщик по ссылке · год',       short: 'Год',   price: 9600, usd: 110,  months: 12, devices: 2, crew: 2 },
  link5_month:  { group: 'link5',  title: 'Цех по ссылке · месяц',         short: 'Месяц', price: 3500, usd: 40,  months: 1,  devices: 2, crew: 5 },
  link5_year:   { group: 'link5',  title: 'Цех по ссылке · год',           short: 'Год',   price: 28000, usd: 320, months: 12, devices: 2, crew: 5 },
  link10_month: { group: 'link10', title: 'Большой цех по ссылке · месяц', short: 'Месяц', price: 6000, usd: 69,  months: 1,  devices: 2, crew: 10 },
  link10_year:  { group: 'link10', title: 'Большой цех по ссылке · год',   short: 'Год',   price: 48000, usd: 549, months: 12, devices: 2, crew: 10 }
};

window.AIVO_PAY = {
  // Наш сервер: создаёт платёж Finik и включает доступ после подтверждения
  finikApi: 'https://diary.aivoscan.work/api/finik',
  // Ссылка на оплату M Bank (QR в img/pay-mbank-qr.svg сделан из неё же)
  mbankUrl: 'https://app.mbank.kg/qr/#00020101021132440012c2c.mbank.kg01020210129967062060061302125204999953034175906ALI%20T.63040157',
  receiver: 'ALI T.',
  // Visa для переводов из других стран (только номер карты, без срока и CVV)
  card: '4177 4901 7496 2888',
  whatsapp: '996990551884'
};

window.aivoFormatSom = function (n) {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' сом';
};
