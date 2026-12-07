import { EVIDENCE } from './case.mjs';

function normalize(value) {
  return String(value ?? "").slice(0, 12000).normalize("NFKC").toLowerCase()
    .replace(/ё/g, "е").replace(/[–—−]/g, "-").replace(/\r\n?/g, "\n")
    .replace(/[^\S\n]+/g, " ").trim();
}

function splitClaims(text) {
  return text.split(/[.!?;\n]+|,\s*(?:но|зато|а)\s+|\s+однако\s+/u)
    .map(s => s.trim()).filter(Boolean);
}

const answers = {
  printRun: "Типография нашла наряд по номеру заказа. Сверьте литеру с оттисками и письмом Егора.",
  family: "Вам передали всю расписку. Теперь можно прочесть строку, которая на копии попала на сгиб.",
  sound: "Звукоархив прислал журнал. Сверьте источник дорожки с тем, что слышал свидетель.",
  image: "Ассистентка передала лицевую сторону съёмочного листа. На нём записано, как работали обе камеры.",
  wide: "Архив выдал выписку с общего плана. В ней описан весь отрезок вокруг падения.",
  portraits: "Архив прислал две полосы портретной камеры. На каждой указан свой дубль.",
  neutral: "В описи нет материала по этому запросу. Вопрос сохранён.",
  clarify: "Что именно должен найти архив? Оставьте в запросе один вопрос."
};

function reply(branch, answer = answers[branch]) {
  return { branch, answer };
}

// Correct one slip in the names of archive objects only. An unfamiliar or
// misspelled person's name in the verdict is left to the players to confirm.
const catalogueWords = ["расписку", "расписка", "фонограмму", "фонограмма", "микрофон",
  "фотографию", "фотографии", "коллаж", "портретной", "портретная", "контактный", "ведомость"];
function oneTypo(word, target) {
  if (Math.abs(word.length - target.length) > 1 || word[0] !== target[0]) return false;
  let i = 0;
  while (i < Math.min(word.length, target.length) && word[i] === target[i]) i++;
  if (word.length !== target.length) {
    const [long, short] = word.length > target.length ? [word, target] : [target, word];
    return long.slice(i + 1) === short.slice(i);
  }
  return word.slice(i + 1) === target.slice(i + 1)
    || (word[i] === target[i + 1] && word[i + 1] === target[i] && word.slice(i + 2) === target.slice(i + 2));
}

export function route(round, text, sourceIds = []) {
  const full = normalize(text);
  if (!full) return reply("clarify");
  const refs = new Set(Array.isArray(sourceIds) ? sourceIds : []);
  // A request can decline a source, or mention an object as the subject of a payment.
  // A note about a completed check does not request that source a second time.
  const pending = full.split(/(?<=[.!?;])\s+|\n+/u).filter(sentence => {
    const alreadyRead = /уже\s+(?:видели|читали|посмотрели|прочитали|разобрали|проверили|сверили|получили)/u.test(sentence);
    const asking = /\?|пришли|покаж|хотим|нуж|запрос|дайте|повтор|но |заново/u.test(sentence);
    return !alreadyRead || asking;
  }).join(" ");
  const question = pending.replace(/(?<!\p{L})\p{L}{6,11}(?!\p{L})/gu, word =>
    catalogueWords.includes(word) ? word : catalogueWords.find(term => oneTypo(word, term)) || word)
    .replace(/(?:не интересу(?:ет|ют)|не проверя(?:ем|йте)|не надо проверять|не про|не нужен|не нужна|не нужны|(?:^|[,;:])\s*не)\s+[^,;.!?\n]{1,100}(?:[,;.!?\n]|$)\s*(?:а\s+)?/gu, " ")
    .replace(/(?:вместо|а не)\s+[^,;.!?\n]+/gu, " ");
  const receipt = /распис[коч]|распи[сш]а[лт]|за что.{0,26}(?:получ|плат|взял|перев)|назначени.{0,12}(?:сумм|платеж|перевод)|получил.{0,14}деньг|плат[аеуы].{0,16}(?:портрет|фотограф)|прав[оа].{0,12}публик|расчет.{0,10}с семьей|разверн\p{L}* семейн.{0,12}документ/u.test(question);
  const finance = /рубл|платеж|платил|платит|уплат|выплат|оплат|деньг|денег|денежн|средств|компенсаци/u.test(question);
  const accounting = /ведомост|фонд|пациент|лечени|десят.{0,10}строк/u.test(question);
  const family = receipt || (finance && (!accounting || /егор|семь[еяи]|семейн/u.test(question)));
  const sound = /звук|звуч|голос|фоногра?м+|микрофон|аудио|дорожк|слыш|вживую|(?:пленк|кассет).{0,18}слуш/u.test(question);
  const image = /видео|кадр|сним|фото|коллаж|изображ|скле|съемочн.{0,10}лист|лист.{0,10}съемк|пересылк|скриншот|исходник.{0,18}картин/u.test(question);
  const wideDoc = /общ\p{L}*\s+(?:непрерывн\p{L}*\s+)?план|(?:полный|целый|необрезанный|непрерывный)\s+(?:кадр|план|отрезок)|камер[ауы]\s+(?:целиком|общего плана)/u.test(question);
  const portraitDoc = /портретн.{0,16}(?:камер|план|лист|полос)|портретк[ауеи](?!\p{L})|контактн.{0,10}лист|обе (?:ее |эти |их )?полосы/u.test(question);
  const wide = wideDoc || /(?:у|возле|рядом с)\s+(?:самой\s+)?вер(?:ы|ой)|у монитора|падени|толч[ок]|толкнул|встал.{0,8}стол|что (?:произошло|случилось) (?:с|у) вер/u.test(question);
  const portrait = portraitDoc || /за столом|за стол.{0,12}(?:сид|втор)|рассадк|сидел|сидящ|(?:кто|лица|имена).{0,20}(?:чтец|полос)|мест[ао] чтец/u.test(question);
  const unsupported = /(?:уличн|наружн).{0,14}камер|камер.{0,16}(?:на улице|у входа|снаружи)|переписк|телефонн.{0,10}(?:звон|сообщ)|геолокац|биллинг|отпечатк.{0,12}пальц|анализ крови|днк|обшук|обыск/u.test(question);
  const first = Number(round) === 1;
  const paymentForPhoto = receipt && /(?:за (?:мамин[уы] |право )?(?:портрет|снимок|фотограф)|прав[оа] на (?:публикаци|снимок|портрет))/u.test(question);
  const audioInVideo = /(?:на|в|из) видео.{0,35}(?:голос|звук|слыш|звуч)|(?:голос|звук|дорожк).{0,14}(?:на|в|из) видео/u.test(question);
  const printSources=['proofA','proofB','proofMail'].some(id=>refs.has(id));
  const aboutPrint=first&&printSources&&/оттиск|макет|буклет|типограф|тираж|уш[её]л в печать|напечатали|заказ.{0,4}14/u.test(question);
  const candidates = (first
    ? [[aboutPrint, "printRun"], [family, "family"], [sound, "sound"], [(image || wide || portrait) && !aboutPrint && !paymentForPhoto && !audioInVideo, "image"]]
    : [[wideDoc || (!portraitDoc && wide && !(portrait && /(?:когда|во время|в момент) .{0,12}(?:упала|падения|толчка)/u.test(question))), "wide"],
       [portraitDoc || (!wideDoc && portrait), "portraits"]])
    .filter(([matched]) => matched).map(([,branch]) => branch);
  if (candidates.length > 1 || (unsupported && candidates.length && / и | ещё | еще /u.test(question))) return reply("clarify");
  if (unsupported) return reply("neutral");
  if (candidates.length === 1) return reply(candidates[0]);
  if (first && refs.has("receiptFold") && /за что|за какую|что (?:он|ему).{0,10}(?:взял|получил)|назначение|сумм/u.test(question)) return reply("family");
  if (first && (refs.has("audioClip") || refs.has("levVoice")) && /откуда|источник|чей|у микрофона|слышал/u.test(question)) return reply("sound");
  if (first && refs.has("collage") && /оригинал|исходник|подпи[сьс]|одноврем|снят[оы]|обрезк/u.test(question)) return reply("image");
  if (/оригинал записи|откуда (?:эта|взялась) запись|чья это запись/u.test(question)) return reply("clarify","О какой записи идёт речь? Приложите её или опишите своими словами.");
  if (!first && refs.has("collage") && /исходник|оригинал|весь кадр|сопостав/u.test(question)) return reply("clarify","Что именно вы рассчитываете узнать по исходнику снимка?");
  if (/^(?:он|она|они|где (?:он|она|они)|кто это|что там|а он|а она|проверить|уточнить|проверим|оригинал|исходник|пришлите все|дайте все)(?:\s|[?!.,-]|$)/u.test(question) && question.length < 45) {
    return reply("clarify","Уточните, о ком или о каком материале ваш вопрос.");
  }
  return reply("neutral");
}

const names = {
  inga: /(?<![\p{L}])(?:инг(?:а|и|у|е|ой|ою)|ракитин(?:а|у|ой|ою|е|ы)|распорядительниц(?:а|у|ы|ей))(?![\p{L}])/u,
  egor: /(?<![\p{L}])(?:егор(?:ом|а|у|е)?|синицын(?:ым|а|у|е)?|сын али|сына али)(?![\p{L}])/u,
  lev: /(?<![\p{L}])(?:лев|льв(?:а|ом|у|е)|громов(?:а|ым|у|е)?|монтажер(?:а|у|ом)?)(?![\p{L}])/u
};
const explicitOpen = /(?:не (?:смогли |удалось |можем |получилось )?(?:установи(?:ть|ли)|выясни(?:ть|ли)|определи(?:ть|ли)|назвать|доказать)[\s,]*(?:кто|имя|личность|винов|убийц|это|$)|никого (?:пока )?не (?:обвиняем|обвиняю|назовем)|не обвиняем никого|воздерживаемся от обвинения|остав(?:ить|ляем|или) (?:дело )?открытым|дело открыто|оснований (?:пока )?недостаточно|(?:доказательств|данных|улик)\s+(?:пока )?(?:мало|недостаточно|не хватает)|недостаточно (?:оснований|доказательств|данных|улик)(?: для обвинения)?|(?:виновни[кц]\p{L}*|убийца|кто именно)\s+(?:пока )?(?:неизвест|не (?:установ|известн)))/u;
const speech = /(?:по словам|из слов|с чужих слов|(?:по версии|по мнению|согласно словам) (?:свидетел|льва|инги|егора|автора|выпускающ)|(?:согласно|по) (?:пересылке|подписи|слухам)|в пересылке|в подписи|пересылка (?:гласит|обвиняет|утверждает)|обвиня(?:ла|ет) (?:его )?пересылка|сказа(?:ла?|ли)|говори(?:т|ла?|ли)|утвержда(?:ет|ла?|ют)|написа(?:но|ли|л|ла)|цитир|как (?:полагает|считает) (?:лев|инга|егор))/u;
const uncertain = /(?:возможно|наверн|вероятно|скорее всего|может быть|мог(?:ла|ли)? бы|то ли|либо|под вопросом|подозрева|вопрос открыт|не исключаем|гипотез|нет уверенности|не уверен|сомнева|не знаем|(?<![\p{L}])или(?![\p{L}])|\?)/u;
const guilt = /(?:убийц|убил|убив|винов|совершил|ответствен.{0,12}гибел|столкн|толкн|сброс|обвиня(?:ем|ю)(?!\p{L})|обвинить|это (?:сделал|был)|лишил.{0,12}жизни)/u;
const denyGuilt = /(?:не\s+(?:убил|убийц|винов|толк|столк|соверш|сброс|обвиня|мог|сделал|причаст|она(?:\s|$)|(?:сама? )?(?:инг[ауие]|ракитин|распорядительниц|егор|синицын|лев(?:\s|$)|льв|громов|монтажер))|невинов|непричаст|исключаем|оправдываем|не (?:счита|дума|соглас|верим|верю|утвержда|полага)|нет доказательств|не доказано|не могла быть|не мог быть|якобы)/u;
const plainName = /^(?:(?:наш(?:а версия| вывод| вердикт| ответ)|мы считаем|по нашему мнению|выбираем|это (?:была? )?|точно|вердикт|ответ)[\s,.:-]*)?(?:инг[ау](?: ракитин[ау])?|ракитин[ау]|распорядительниц[ау] фонда|егор[а]?(?: синицын[а]?)?|синицын[а]?|сын[а]? али|лев(?: громов)?|льва(?: громова)?|громов[а]?|монтажер[а]?)[\s,.-]*$/u;

const otherActor = /(?<!\p{L})(?:ас[яю]|миш[ау]|жен[яю]|тимур[а]?|ра[яю]|кост[яю]|наил[ьяю]|охранник[а]?|оператор[а]?|ассистентк[ау]|помощниц[ау] режиссера|кто-то (?:четвертый|посторонний))(?!\p{L})/u;
const observedAccident = /(?:вера (?:упала|оступилась|упала вниз)\s+сама|вера сама (?:оступилась|упала)|это (?:был )?несчастный случай|никто (?:веру |ее )?не толкал)/u;
const firstPerson = /(?:мы (?:считаем|установили|заключили|обвиняем)|наш(?: вывод|е заключение|а версия| вердикт)|по нашему мнению)/u;

function isReported(claim) {
  // Indirect speech often comes *after* the accusation ("Егор виноват, сказала Инга").
  // The portion identified as the team's own finding has precedence only when it is explicit.
  return speech.test(claim) || /(?:чужая версия|по слухам|обвинил[аи]? |версия (?:льва|инги|егора)|так считает|якобы|сообщил[аи]? |подписано|написали в|в письме|в сообщении|обвиняют|пишут,? что|(?:признал[асиь]*|уверяет|слышал[аи]?|твердит),? что|сначала (?:думали|считали))/u.test(claim);
}

function leavesOpen(text) {
  const defer = /(?:обвинение|вердикт)\s+(?:пока\s+)?(?:откладываем|отложим)|(?<!не )(?<!не будем )(?:(?:откладываем|отложим) (?:пока )?(?:обвинение|вердикт))/u;
  return explicitOpen.test(text)
    || splitClaims(text).some(claim => !isReported(claim) && !uncertain.test(claim) && defer.test(claim))
    || /^(?:никого|не знаем|неизвестно|неясно|пока не установили)[.! ]*$/u.test(text)
    || /кто (?:именно |это )?(?:виноват|убил|толкнул|был убийцей)[,\s-]+(?:мы )?не знаем|(?:отказываемся|не беремся) (?:обвинять|назвать)|материалов недостаточно,? чтобы обвинить/u.test(text);
}

function isNamedChoice(claim) {
  const writing = claim.match(/(?:^|[:,]\s*)(?:(?:мы|я) )?(?:впишем|вписываем|записываем|запишем|укажем)\s+(.+)$/u);
  const stripped = (writing?.[1] ?? claim).replace(/^(?:(?:(?:мы |я )?(?:думаем|считаем|думаю|уверена?|уверены)|по мне|по нашим (?:источникам|данным)|на наш взгляд|все[- ]таки|значит|наш ответ|поэтому|по нашему мнению)[\s,.:!-]+(?:что\s+)?)+/u, "")
    .replace(/^(ракитин[ау])\s+(инг[ау])$/u, "$2 $1");
  if (plainName.test(stripped)) return true;
  const complete = stripped.match(/^(\p{L}+)\s+(ракитина|ракитину|синицын|синицына|громов|громова)$/u);
  if (!complete) return false;
  const givenNames = {ракитина:"инга",ракитину:"ингу",синицын:"егор",синицына:"егора",громов:"лев",громова:"льва"};
  return oneTypo(complete[1], givenNames[complete[2]]);
}

function subjectOfVerdict(input) {
  const text = normalize(input);
  const unquoted = text.replace(/«[^»]*»|"[^"]*"|“[^”]*”|„[^“]*“/gu, " ").replace(/[^.!?;\n]*\?/gu," ")
    .replace(/(?:аля|али|алю|алей)\s+синицын\p{L}*/gu,"аля")
    .replace(/\((?:распорядительница|сотрудница|руководительница|глава|монтажер|сын)[^()]*\)/gu, " ")
    .replace(/не по слухам[:,]?\s*/gu, "")
    .replace(/(не винов(?:ат[аы]?|н[аы]?)),\s*это /gu, "$1; это ")
    .replace(/,\s*(?=(?:поэтому |значит[, ]|так что |наш вывод|мы обвиняем|теперь (?:мы )?обвиняем|на самом деле))/gu,"; ")
    .replace(/,\s*(?:егор|лев|инга)\s+(?:видел|слышал|смотрел|сидел)[^.!?;]*/gu, "");
  if (/(?:он[ау]?|его|ее|их)\s+не обвиня[ею]|не обвиня(?:ем|ю)\s+(?:его|ее|их)/u.test(unquoted)
      && !/(?:но|зато|на самом деле|настоящ(?:ая|ий))\s/u.test(unquoted)) return leavesOpen(unquoted) ? "open" : "review";
  const subjects = new Set();
  for (const sentence of splitClaims(unquoted)) {
    const ownPosition = sentence.match(firstPerson);
    const claim = ownPosition && isReported(sentence.slice(0,ownPosition.index))
      ? sentence.slice(ownPosition.index) : sentence;
    if (isReported(claim) || uncertain.test(claim) || leavesOpen(claim)) continue;
    if (observedAccident.test(claim)) { subjects.add("accident"); continue; }
    if (denyGuilt.test(claim) || /^(?:(?:это|точно|убийца|виновата?)\s+)?не\s/u.test(claim)) continue;
    if (/мог(?:ла|ли)? (?:легко )?(?:убить|столкнуть|толкнуть)|(?:обвиня|винов|ответствен).{0,26}(?:в подлог|в сокрыти|в краже|в утечке|в том, что (?:перев|скрыл|взял)|за титры|за список)/u.test(claim)) continue;
    const people = Object.keys(names).filter(key => names[key].test(claim));
    if (otherActor.test(claim) && guilt.test(claim) && !people.length) { subjects.add("other"); continue; }
    // Grammatical object matters. The victim or a different named person can be the subject of the verb.
    if (/(?:вера|ланская|режиссер)\s+(?:сама\s+)?(?:столкнула|толкнула|убила)\s/u.test(claim)) continue;
    if (people.length !== 1 || otherActor.test(claim)) continue;
    const label = claim.replace(/^(?:по нашему мнению|мы считаем),\s*/u,"");
    if (guilt.test(claim) || isNamedChoice(label)) subjects.add(people[0]);
  }
  if (subjects.size === 1 && !leavesOpen(unquoted)) return [...subjects][0];
  if (!subjects.size && leavesOpen(unquoted)) return "open";
  return "review";
}

const takeTwo = /(?:втор(?:ой|ого|ом|ому|ую|ая|ою|ым)\s+(?:съемочн\p{L}+\s+)?(?:дубл|запис|полос|попытк|проход|съемк)|(?:дубл[еяью]?|дубль|полос[аеуы])\s*(?:№|номер|под номером|n)?\s*(?:2(?!\d)|два|втор\p{L}*)|(?<![\p{L}\d])2(?:\s*[- ]?\s*(?:й|м|го|ой|ом|ую))?\s+(?:дубл|полос)|(?:при|на|во время) повторн\p{L}* (?:съемк|запис|дубл)|(?:во время|на|в) повтор[ае]|19[:.]18(?!\d))/u;
const takeOne = /(?:перв\p{L}*\s+(?:дубл|запис|полос|съемк)|(?:дубл[еяью]?|дубль|полос[аеуы])\s*(?:№|номер)?\s*(?:1(?!\d)|один|перв\p{L}*)|в первом\s+(?:за столом|сидел)|19:12(?!\d))/u;
const markAlya = /(?<!\p{L})аля(?!\p{L})|(?:им(?:я|енем)|фамили[яей]) (?:али|мамы егора|матери егора)/u;
const seats = /(?:за\s+(?:чтецким\s+)?стол(?:ом|а)|на (?:своих )?местах (?:для )?чтецов|на (?:обоих )?стульях|на скамье чтецов|мест[ао] чтецов|чтецк\p{L}*\s+мест)/u;
const sit = /(?:сид[ияе]|сидят|сидел|сидев|сидящ|сидяч|сели|остаются|остались|оставались|занима|занял|размещен|не\s+встав|не встав|не поднимались)/u;
const meetingTime = /(?:момент|падени|толчк|происшеств|гибел|у монитор|когда вера (?:погибла|упала)|00:42)/u;
const positiveAction = /(?:столкн|толкн|толка[ле]|сброс|пихн|оттолк|(?:сделал|нанес|совершил)\p{L}*\s+толчок)/u;
const noAction = /(?:не\s+(?:толк|столк|сброс|пих|оттолк)|толчка не (?:было|видно)|никто (?:веру |ее )?не толкал|падени\p{L}* (?:было )?случайн|вера (?:упала сама|сама упала))/u;
const twoPeople = /(?:дво[еиюя]|двоих|двух|двумя|оба|обоих|обеих|два (?:гостя|человека|чтеца)|две фигуры)/u;
const thirdGuest = /(?:трет\p{L}*|оставш\p{L}*|стоящ\p{L}*|стоявш\p{L}*|тот,? кто|еще один гость|другой гость)/u;
const atDeskDenied = /(?:никто не сид|оба не сид|не сид(?:ел|ит|ят|ели)|(?:егор|лев|громов|синицын) (?:там )?не (?:был|сид)|за столом (?:ни|никого)|двое (?:встали|ушли|поднялись)|только один (?:гость )?(?:сидел|остался за столом))/u;

function includesPair(claim) {
  if (!names.egor.test(claim) || !names.lev.test(claim)) return false;
  return /(?:егор\p{L}*|синицын\p{L}*)\s*(?:,|\s+(?:и|со?|рядом со?|вместе со?))\s*(?:лев|льв\p{L}*|громов\p{L}*)|(?:лев|льв\p{L}*|громов\p{L}*)\s*(?:,|\s+(?:и|со?|рядом со?|вместе со?))\s*(?:егор\p{L}*|синицын\p{L}*)/u.test(claim)
    || (/слева/u.test(claim) && /справа/u.test(claim));
}

function asSet(refs) {
  return new Set(Array.isArray(refs) ? refs.filter(id => Object.hasOwn(EVIDENCE, id)) : []);
}

// Preserve quotations from archive documents, including «АЛЯ». A theory that the
// team attributes to someone else or explicitly withdraws is not its evidence.
const proposedTheory = /(?:чуж(?:ая|ую) верси|предл(?:ожи|ага)\p{L}*.{0,26}(?:версию|гипотезу|реконструкцию)|(?:версия|гипотеза) (?:редактора|коллеги|свидетеля)|по версии (?:редактора|коллеги|свидетеля)|(?:раньше|поначалу|сначала) (?:мы )?(?:думали|считали|предполагали))/u;
const retractsTheory = /(?<!не )(?:отвергли|отвергаем|отбросили|отбрасываем|отказались от|отметаем)|не (?:принимаем|разделяем|поддерживаем)|(?:с этим|с ней|с этой версией) (?:мы )?не согласны/u;
function ownEvidence(text) {
  if (!proposedTheory.test(text) && !retractsTheory.test(text)) return text;
  const withoutQuotes = text.replace(/«[^»]+»|"[^"]+"|“[^”]+”|„[^“]+“/gu, (quote, at) => {
    if (quote.trim().split(/\s+/u).length < 3) return quote;
    const before = text.slice(0, at).split(/[.!?;\n]/u).at(-1);
    const after = text.slice(at + quote.length).replace(/^[\s,.:;!?—–-]+/u, "").split(/[.!?;\n]/u)[0];
    return proposedTheory.test(before) || retractsTheory.test(after) ? " " : quote;
  });
  const kept = [];
  let proposalStart = -1;
  for (const claim of splitClaims(withoutQuotes.replace(/[^.!?;\n]*\?/gu, " "))) {
    if (retractsTheory.test(claim)) {
      if (proposalStart >= 0) kept.length = proposalStart;
      else if (/^(?:(?:мы|я) (?:ее|это|эту версию|эту гипотезу)|(?:эту версию|эту гипотезу|это утверждение) (?:мы )?)/u.test(claim)) kept.pop();
      proposalStart = -1;
      continue;
    }
    if (proposalStart >= 0 && /(?:по наш(?:ей|им)|наш(?: вывод|а реконструкция)|мы (?:установили|сверили|проверили|нашли))/u.test(claim)) {
      kept.length = proposalStart;
      proposalStart = -1;
    }
    if (proposedTheory.test(claim)) proposalStart = kept.length;
    kept.push(claim);
  }
  if (proposalStart >= 0) kept.length = proposalStart;
  return kept.join(". ");
}

// Compare statements inside the same sentence. In particular, names attached to
// one take cannot identify the people in the other by a matching time counter.
function proofClaims(text) {
  const withTakes = text.replace(/,\s*(?=(?:во втор|в первом|второй дубль|первы[йм] дубл))/gu, "; ");
  return splitClaims(withTakes.replace(/[^.!?;\n]*\?/gu, " ")).filter(claim =>
    !/(?:по словам|как (?:уверяет|говорит)|лев (?:говорит|считает)|мне кажется|с чужих слов|якобы)/u.test(claim)
    && !uncertain.test(claim));
}

const card = /карточ|таблич|надпис|плашк|оборот|пометк|обозначен/u;
const lieWords = /лгал|солга|обман|врал|соврал|лож[ьн]|алиби|уверя|показа|объясн|утверж|настаива|притвор|заяв|сказа|говори|пишет|написала|будто|якобы/u;
const deniesTestimony = /(?:не (?:лгала|солгала|врала|соврала|утверждала|говорила|заявляла)|(?:это|сказала|говорила) правд|алиби (?:верно|подтвержд)|подтвержда\p{L}* (?:ее )?алиби|(?:будто|что|якобы)\s+(?:она\s+)?(?:там\s+)?не (?:сидела|была|находилась))/u;
const onCamera = /кадр|портрет|полос|контактн.{0,8}лист|съемк|у6/u;
const moneyWords = /выплат|компенсаци|деньг|денег|дол[яиюе]|сумм|строк|средств|перевод|семейн.{0,8}пай/u;
const treatment = /лечени|лечить|счет\p{L}* (?:за операц|пациент)|оплат\p{L}* операци|пятер\p{L}* пострада|(?:пяти|пятерым) (?:выживш|пациент)/u;
const transfer = /переве|перевод|перенес|перенос|перераспредел|направ|перечисл|отдал|передал|перекин|пошл|ушл|оплат|потрат/u;
const accountable = /подпис|подпись|распоря|переве|перенес|направ|перечисл|отдал|передал|решени\p{L}* (?:приняла |принадлежит )?(?:инг|ракитин)|по (?:ее )?(?:решению|указанию)/u;
const falsePayment = /не (?:подпис|направ|перев[ео]|переда|оплат|перечисл|на лечени)|лечени\p{L}*\s+не (?:состоя|оплат)|себе в карман|(?:украла|присвоила|прикарманила|забрала себе)/u;
const approves = /утверд|одобр|согласова|разреш|подпис|взяла.{0,12}ответствен|решила (?:убрать|сократи)|дала добро|согласилась (?:на|вырезать)|санкционир/u;
const shortened = /сокращ|девят|девять|убра|исключ|неполн|вырез|без (?:десятой|имени|фамилии али|али(?!\p{L}))|урезан|усечен|вычерк/u;
const oldList = /титр|спис[ок]|списк|фамил|монтаж|фильм|имен/u;

function motiveFacts(text) {
  const claims = splitClaims(text.replace(/,\s*(?:ведь|потому что|поскольку)\s+/gu, "; "))
    .filter(c => !uncertain.test(c) && !/(?:могла|мог) (?:подписать|утвердить|заплатить|перевести|согласовать)/u.test(c));
  // A signature and the purpose may be in consecutive sentences. Do not join
  // distant mentions from a different account or ascribe Vera's decision to Inga.
  const statements = claims.map((claim, i) => {
    const next = claims[i + 1] || "";
    return {claim, adjacent: (claim + ". " + next).trim()};
  });
  const falseFinancial = claims.some(c => falsePayment.test(c.replace(/не\s+(?:украла|присвоила|прикарманила|забрала себе)/gu, "")));
  const financial = !falseFinancial && statements.some(({claim, adjacent}) => {
    const signature = names.inga.test(claim) && accountable.test(claim);
    const disposition = moneyWords.test(claim) && treatment.test(claim) && transfer.test(claim);
    const nextIsSignature = signature || (disposition && names.inga.test(adjacent) && accountable.test(adjacent));
    return nextIsSignature && moneyWords.test(adjacent) && treatment.test(adjacent) && transfer.test(adjacent);
  });
  const deniesEdit = /не\s+(?:утвержда|утверд|подпис|одобр|согласова|разреш)|не была согласна|(?:подписала|утвердила|одобрила) (?:только )?полный список/u;
  const edit = !claims.some(c => /вер[аыуеой]|ланск|режиссер/u.test(c) && deniesEdit.test(c))
    && claims.some(c => /вер[аыуеой]|ланск|режиссер/u.test(c)
      && approves.test(c) && shortened.test(c) && oldList.test(c));
  return {financial, edit};
}

function assessFacts(report, subject) {
  const lie = ownEvidence(normalize(report.lie));
  const proof = ownEvidence(normalize(report.proof));
  const refs = asSet(report.refs);
  const claims = proofClaims(proof);
  const motive = motiveFacts(ownEvidence(normalize(report.why)) + ". " + proof);
  const isSecond = c => takeTwo.test(c) || /(?:во втор(?:ом|ой)|второй\s*[-:=])/.test(c);
  const takeWrong = c => (takeOne.test(c) && markAlya.test(c) && !isSecond(c))
    || /(?:выбираем|совмещаем|берем|подходит|нужен)\s+(?:именно\s+)?перв\p{L}*\s+дубл/u.test(c)
    || /(?<!\p{L})не\s+(?:во\s+)?втор\p{L}*\s+дубл/u.test(c);
  const badTake = claims.some(takeWrong);
  const markDenial = /(?:не (?:было |видно |написано |читалось |появилась )?(?:надписи |имени )?[«"]?аля|надпис\p{L}*.{0,8}аля.{0,8}нет|нет (?:никакой )?(?:надписи|имени|слова) [«"]?аля)/u;
  const take = !badTake && !claims.some(c => markDenial.test(c))
    && claims.some((c, i) => {
      if (!markAlya.test(c)) return false;
      const markerContext = card.test(c) || /(?:лист|опись|описи|у1|дубль\s*(?:№?\s*2)?\s*[:=–-]|(?:во втором|второй)\s*[-:=]?\s*(?:с [«"]|[«"]?аля)|аля[»"]?\s*[-=:])/u.test(c);
      if (isSecond(c) && markerContext) return true;
      // "У стола карточка «Аля». Значит, это второй дубль."
      const before = claims[i - 1] || "", after = claims[i + 1] || "";
      return card.test(c) && ((isSecond(after) && /^(?:это|значит|стало быть|поэтому|так|следовательно|по (?:листу|описи))/u.test(after))
        || (isSecond(before) && /(?:потому что|по (?:карточке|надписи)|там |на (?:ней|нем|карточке)|видн|помет)/u.test(c)));
    });

  const refuted = claims.filter(c => /солгал|обман|ложн|ложь|опроверг|алиби.{0,10}(?:руш|неверн)/u.test(c));
  const trustsAlibi = /(?<!не )(?:мы ей верим|я ей верю|верим ей|верю ей|согласны с ее (?:словами|объяснением)|принимаем ее алиби)/u.test(lie);
  const lied = !trustsAlibi && [...splitClaims(lie), ...refuted].some(c => {
    const speaker = names.inga.test(c) || (subject === "inga" && /(?<!\p{L})она(?!\p{L})|сидела|стояла|была|оставалась/u.test(c));
    const statement = c.split(/(?:что|будто|якобы)\s+|:\s*/u).at(-1);
    if (/(?:стояла|пробегала|проходила|ушла из-за)/u.test(statement) && !/сидела/u.test(statement)) return false;
    if ((names.egor.test(statement) || names.lev.test(statement)) && !/(?:сидела|была|читала|находилась|со львом|с егором)/u.test(statement)) return false;
    if (!names.inga.test(c) && (names.egor.test(c) || names.lev.test(c))) return false;
    return speaker && seats.test(c) && (takeTwo.test(c) || meetingTime.test(c))
      && (lieWords.test(c) || /сидела|находилась|была|оставалась|место/u.test(c))
      && !(takeOne.test(c) && !takeTwo.test(c))
      && !/(?:не (?:за|у) столом|встала из-за стола)/u.test(c)
      && !deniesTestimony.test(c);
  });

  const twoSeated = claims.some(c => (twoPeople.test(c) || includesPair(c))
    && (sit.test(c) || seats.test(c)) && !atDeskDenied.test(c) && !/(?:двое|оба) стояли|стояли за столом/u.test(c));
  const namesAttacker = claims.some(c => /(?:по общему плану|общий план|на общем плане).{0,55}(?:узна[лют]|видно лицо|четко видно,? (?:что|как) инг)/u.test(c)
    && names.inga.test(c) && !/не (?:узнать|видно|различ)/u.test(c));
  const portraitView = /портретн\p{L}* (?:план|камер|полос|кадр)|(?<![\p{L}\d])у6(?![\p{L}\d])/u;
  const wideView = /общ(?:ем|ий|его|ей|ая|ую) (?:план|камер|кадр)|(?<![\p{L}\d])у5(?![\p{L}\d])/u;
  const wrongCameraForEvent = claims.some(c => portraitView.test(c) && !wideView.test(c)
    && positiveAction.test(c) && !noAction.test(c) && !/не (?:видн|показыв|попал)/u.test(c));
  const wrongCameraForFaces = claims.some(c => wideView.test(c) && !portraitView.test(c)
    && includesPair(c) && /опозна|узна|различим\p{L}* лица|видны лица/u.test(c)
    && !/не (?:опозна|узна|различ|видн)/u.test(c));
  const action = claims.some(c => positiveAction.test(c) && !noAction.test(c)
    && !/(?:смотрел|видел|наблюдал|написал|сказал),? (?:как|что)|мог(?:ла)? (?:столкнуть|толкнуть|сбросить)/u.test(c)
    && (thirdGuest.test(c) || names.inga.test(c)) && /вер[уыае]|режиссер|(?:^| )ее(?: |$)|столкнул(?:а)? вниз/u.test(c));
  const rejectsEvent = claims.some(c => noAction.test(c) &&
    (thirdGuest.test(c) || names.inga.test(c) || !(names.egor.test(c) || names.lev.test(c))));
  const wide = action && twoSeated && !namesAttacker && !rejectsEvent && !wrongCameraForEvent;

  const falsePair = claims.some(c => takeTwo.test(c) && (seats.test(c) || sit.test(c))
    && names.inga.test(c) && (names.lev.test(c) || names.egor.test(c))
    && !/(?:не инг|вместо инги)/u.test(c));
  const pair = !badTake && !falsePair && !wrongCameraForFaces && claims.some(c => {
    if (!includesPair(c) || atDeskDenied.test(c) || (takeOne.test(c) && !takeTwo.test(c))) return false;
    return (sit.test(c) || seats.test(c) || onCamera.test(c) || /чтец/.test(c))
      && (isSecond(c) || take);
  });
  const noFinding = /не (?:знаем|смогли|установили|хватает|проверяли|нашли)|недостаточно|нет (?:ответа|версии|доказательств|данных)|пока (?:неясно|неизвестно)|догадк|предполож/u;
  const recognizedProof = noFinding.test(proof) || /^[\s,.:;у\d+/-]+$/u.test(proof) || claims.some(c =>
    markAlya.test(c) || seats.test(c) || positiveAction.test(c) || takeOne.test(c)
    || oldList.test(c) || (moneyWords.test(c) && (transfer.test(c) || treatment.test(c)))
    || takeTwo.test(c) || /(?:пересылк|подпис|фото|источник|улик|доказательств|кадр|свидетел|расписк|фамил|титр|деньг|выплат|голос|звук|слыш|пленк|кассет|фильм|запис|невинов)/u.test(c));
  return {
    refs, badTake, take, lied,
    money: refs.has("fund") && motive.financial,
    vera: (refs.has("statement") || refs.has("veraTape")) && motive.edit,
    sheet: refs.has("sheet") && take,
    wide: refs.has("wide") && wide,
    portraits: refs.has("portraits") && pair,
    unparsedProof: proof.length >= 12 && !recognizedProof,
    conflictingPosition: (subject==="egor"||subject==="lev") && wide && pair && take,
    differentAccuser: claims.some(c => {
      if (!positiveAction.test(c) || isReported(c) || proposedTheory.test(c) || /(?:будто|сначала|пересылк|подпис[ьи]|гипотез)/u.test(c)) return false;
      const actor = subjectOfVerdict(c);
      return Object.hasOwn(names, actor) && Object.hasOwn(names, subject) && actor !== subject;
    })
  };
}

const titles = {
  solved: "Дело раскрыто",
  guess: "Обвинение не обосновано",
  wrong: "Ошибочное обвинение",
  open: "Дело осталось открытым",
  review: "Формулировке нужна сверка"
};

export function grade(report = {}) {
  const subject = subjectOfVerdict(report.who);
  const facts = assessFacts(report, subject);
  if (subject === "review" || facts.differentAccuser || facts.conflictingPosition || (subject !== "open" && facts.refs.size && facts.unparsedProof)) {
    let field = "who", question = "Каков ваш общий вывод? Назовите того, кого обвиняет команда, или напишите, что пока никого не обвиняете.";
    if (facts.conflictingPosition) {
      field = "proof";
      question = "Сверьте два места в вашем тексте. Где, по вашей версии, находился человек, которого вы обвиняете, в момент падения?";
    } else if (facts.differentAccuser) {
      field = "proof";
      question = "В выводе и в описании события названы разные люди. Какое утверждение команда готова подписать?";
    } else if (subject !== "review") {
      field = "proof";
      question = "Что вы заметили в приложенном материале и какой вывод из этого сделали? Можно сохранить свой текст без оценки.";
    }
    return { points: null, outcome: "review", subject, title: titles.review, field, clarification: question,
      reasons: ["Сохранён исходный протокол. Для этой формулировки автоматическая оценка не выставлена."], checks: [] };
  }
  const checks = [
    {label:"Имя виновника", max:2, points:subject === "inga" ? 2 : 0},
    {label:"Проверяемая ложь о месте", max:2, points:facts.lied ? 2 : 0},
    {label:"Дубль по надписи на карточке", max:1, points:Number(facts.take)},
    {label:"Решение о семейной выплате", max:1, points:Number(facts.money)},
    {label:"Ответственность Веры за список", max:1, points:Number(facts.vera)},
    {label:"У1 · связь описи с кадром", max:1, points:Number(facts.sheet)},
    {label:"У5 · поступок и положение гостей", max:1, points:Number(facts.wide)},
    {label:"У6 · имена за столом", max:1, points:Number(facts.portraits)}
  ];
  const points = checks.reduce((total, c) => total + c.points, 0);
  let outcome;
  if (subject === "open") outcome = "open";
  else if (subject !== "inga") outcome = "wrong";
  else if (points >= 8 && facts.lied && facts.take && facts.sheet && facts.wide && facts.portraits) outcome = "solved";
  else outcome = "guess";
  const reasons = {
    solved: ["Ваша реконструкция связывает помету смены дубля, событие общего плана и имена двух чтецов. В протоколе можно проверить каждое звено."],
    wrong: [{egor: "В нужном дубле Егор сидел за столом рядом со Львом. Подпись к утренней пересылке соединила кадры разных дублей.",
      lev: "Лев сидел за столом в обеих портретных полосах. Его признание о титрах относится к истории первого фильма.",
      accident: "На непрерывном общем плане виден толчок. До и после него все четверо остаются в кадре.",
      other: "Рядом с Верой в это время были трое гостей. Двоих видно за столом на полосе второго дубля."}[subject]],
    guess: ["Редакция назвала Ингу. Для доказанного выпуска нужны проверяемая ложь о её месте и принятая цепочка по трём архивным источникам."],
    open: ["Редакция сознательно оставила дело открытым. Досье и общий ответ доступны для разбора."]
  }[outcome];
  if (facts.badTake) reasons.push("В протоколе расходятся выбранный дубль и обозначение на карточке общего плана.");
  return { points, outcome, subject, title: subject === "accident" ? "Версия о случайном падении опровергнута" : titles[outcome], reasons, checks };
}

