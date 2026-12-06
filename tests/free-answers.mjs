import assert from "node:assert/strict";
import { route, grade } from "../answers.mjs";

// Each example supplies the text a player would send, the material already
// attached, and the expected reading. No model, network or room state is mocked.
const questions = [
  [1, "Можно развернуть расписку? Я хочу увидеть, за что там платили.", ["receiptFold"], "family"],
  [1, "Егор утверждает, что получил деньги за фотографию. За что он расписался на самом деле?", ["egorShort"], "family"],
  [1, "За какую сумму и за что именно?", ["receiptFold"], "family"],
  [1, "Семья получила выплату или только деньги за право публикации?", [], "family"],
  [1, "Откуда звучали слова, можно журнал микрофона?", [], "sound"],
  [1, "Чей голос на фонограмме?", ["collage"], "sound"],
  [1, "Откуда это взялось?", ["levVoice"], "sound"],
  [1, "Посмотрите на пересылку. Снимки сделаны одновременно?", [], "image"],
  [1, "Ищем исходник!", ["collage"], "image"],
  [1, "Не про расписку, а про источник голоса.", [], "sound"],
  [1, "Не нужна фонограмма. Проверьте расписку.", [], "family"],
  [1, "Хочу одновременно получить расписку и звуковую дорожку.", [], "clarify"],
  [1, "Кто совершил преступление?", [], "neutral"],
  [1, "Запросим геолокацию телефона Егора.", [], "neutral"],
  [1, "Кто оплатил счета пациентов по ведомости фонда?", ["fundFront"], "neutral"],
  [1, "Кто это?", [], "clarify"],
  [1, "Откуда эта запись?", [], "clarify"],
  [2, "Хочу видеть весь общий план, в том числе стол.", [], "wide"],
  [2, "Кто оказался возле Веры?", [], "wide"],
  [2, "Что видно у монитора?", [], "wide"],
  [2, "Покажите запись портретной камеры.", [], "portraits"],
  [2, "Кто оставался за столом в момент падения?", [], "portraits"],
  [2, "Чьи лица на полосах?", [], "portraits"],
  [2, "Дайте общий план и обе полосы портретной камеры.", [], "clarify"],
  [2, "Можно исходник?", ["collage"], "clarify"],
  [2, "Хочу переписку сотрудников про камеры у входа.", [], "neutral"],
  [2, "", [], "clarify"],
  [1, "Дайте расипску Егора.", [], "family"],
  [1, "А можно фоногрмму до обрезки?", ["levVoice"], "sound"],
  [1, "Как точно прозвучали два имени?", [], "sound"],
  [1, "Откуда на видео взялся этот голос?", [], "sound"],
  [1, "Что видно в записи с двух камер? Можно видео?", [], "image"],
  [1, "Архив, разверните семейный документ, который он подписал.", ["receiptFold"], "family"],
  [1, "Выдайте снимки камеры снаружи.", [], "neutral"],
  [2, "Пришлите всё.", [], "clarify"],
  [1, "Расписку уже прочитали. Этот голос записали на месте или взяли со старой дорожки?", ["levVoice"], "sound"],
  [1, "Расписку уже видели, но нужен весь лист, можете прислать?", ["receiptFold"], "family"],
  [2, "Дайте обе её полосы с подписями. Кого сняла портретка?", ["sheetFront"], "portraits"],
];
for (const [round, text, refs, branch] of questions) {
  const result = route(round, text, refs);
  assert.equal(result.branch, branch, text);
  assert.ok(result.answer.length > 10, text);
  assert.doesNotMatch(result.answer, /(?:инга|ракитина).{0,30}(?:толкнула|убийца)|за столом были егор и лев/iu);
}

const all = ["sheet", "wide", "portraits", "fund", "statement"];
const example = {
  who: "Мы обвиняем Ингу Ракитину.",
  lie: "Во втором дубле в момент падения Инга уверяла, что сидела за столом.",
  why: "Инга подписала перевод доли семьи на лечение пострадавших. Вера согласовала список без имени Али.",
  proof: "По листу съёмки карточка «Аля» стояла во втором дубле. На общем плане двое гостей сидят за столом, третий толкнул Веру. На портретной полосе второго дубля за столом Егор и Лев.",
  refs: all,
};
const verdicts = [
  ["Сначала думали на Ингу, теперь обвиняем Егора.", "wrong"],
  ["Убийца — Ракитина.", "guess"],
  ["Инга (распорядительница фонда)", "guess"],
  ["Это была Инга.", "guess"],
  ["Не Егор, а Инга.", "guess"],
  ["По словам Льва, это Егор. Мы обвиняем Ингу.", "guess"],
  ["Ребята написали «Инга убила Веру». Никого пока не обвиняем.", "open"],
  ["Оставляем дело открытым.", "open"],
  ["У нас пока недостаточно доказательств для обвинения.", "open"],
  ["Не удалось установить, кто её толкнул.", "open"],
  ["Егор Синицын.", "wrong"],
  ["Веру толкнул Громов.", "wrong"],
  ["Я обвиняю охранника.", "wrong"],
  ["Вера сама упала.", "wrong"],
  ["Инга не виновата.", "review"],
  ["Мы не считаем, что Инга виновата.", "review"],
  ["Возможно, это Инга.", "review"],
  ["Инга могла толкнуть Веру.", "review"],
  ["Кто знает, Инга ли это?", "review"],
  ["«Веру убила Инга», — сказал Лев.", "review"],
  ["Судя по подписи, рядом стоял Егор.", "review"],
  ["Инга виновата в том, что перевела деньги.", "review"],
  ["Вера толкнула Ингу.", "review"],
  ["Всё сделала она.", "review"],
  ["Инга или Егор.", "review"],
  ["Инга убила Веру. Убийца — Лев.", "review"],
  ["Инга виновата, но никого пока не обвиняем.", "review"],
  ["В письме обвиняют Егора, но по нашим источникам это Инга.", "guess"],
  ["Ракитина Инга.", "guess"],
  ["Мы думаем, что это Инга.", "guess"],
  ["За столом были Лев и Егор, значит, Веру толкнула Инга.", "guess"],
  ["Инга толкнула Веру, Егор видел её из-за стола.", "guess"],
  ["Мы не установили, кто виноват.", "open"],
  ["Кто виноват, не знаем.", "open"],
  ["Никого.", "open"],
  ["Ракетина.", "review"],
  ["В письме признались, что Веру толкнула Инга.", "review"],
  ["Инга не виновна, это Лев.", "wrong"],
  ["В копии было написано «это Егор». Обвинение откладываем.", "open"],
  ["Не откладываем обвинение. Мы обвиняем Льва.", "wrong"],
  ["Запишем Ину Ракитину.", "guess"],
  ["Запишем Ину?", "review"],
  ["Впишем Льва или Егора.", "review"],
  ["Мы обвиняем помощницу режиссёра.", "wrong"],
];
for (const [who, expected] of verdicts) {
  const result = grade({who, refs:["collage"]});
  assert.equal(result.outcome, expected, who);
  if (expected === "review") {
    assert.equal(result.points, null);
    assert.equal(result.field, "who");
    assert.doesNotMatch(result.clarification, /инга|ракитин|егор|громов|дубль|карточк/iu);
  }
}

const proofOnly = {
  who: "Ракитина", lie: "Инга заявила, что была за столом во 2-м дубле.",
  proof: "На карточке у стола имя матери Егора. По описи это повторная съёмка в 19:18. Двое с места не вставали. Оставшийся гость пихнул Веру. На второй полосе слева Егор, справа Лев.",
  refs: ["sheet", "wide", "portraits"],
};
const fixture = patch => grade({...example, ...patch});
const row = (result, label) => result.checks.find(c => c.label.includes(label)).points;
const wrongSuspectWithValidFact = grade({
  who:"Мы обвиняем Егора", lie:"Кадры переслали редакции.", why:"Он считал титры несправедливыми.",
  proof:"Вера сама утвердила сокращённый список.", refs:["statement","collage"],
});
assert.equal(wrongSuspectWithValidFact.outcome, "wrong");
assert.equal(wrongSuspectWithValidFact.subject, "egor");
assert.equal(row(wrongSuspectWithValidFact, "Ответственность Веры"), 1);
assert.equal(grade({who:"По словам Егора, убийца — Инга. Мы обвиняем Льва."}).subject, "lev");
assert.equal(grade({who:"Егор или Лев?"}).subject, "review");
assert.equal(grade(example).points, 10);
assert.deepEqual([grade(proofOnly).outcome, grade(proofOnly).points], ["solved", 8]);
assert.equal(fixture({refs:["collage"]}).outcome, "guess");
assert.equal(fixture({proof:"У1, У5, У6.", why:"", lie:""}).points, 2);
assert.equal(fixture({proof:"", lie:""}).points, 4);
assert.equal(fixture({why:"Она боялась огласки. Точных сведений о её мыслях у нас нет."}).points, 8);
assert.equal(fixture({why:"На лечение направили семейную выплату. На распоряжении подпись Инги. Вера одобрила титры из девяти фамилий."}).points, 10);
assert.equal(fixture({why:"Инга присвоила выплату себе в карман. Вера не утверждала сокращённый список."}).points, 8);
assert.equal(fixture({who:"Егор", lie:"", why:"", proof:"Двое сидели за столом. Третий толкнул Веру.", refs:["wide"]}).points, 1);
assert.equal(fixture({lie:"Инга говорила правду, когда сказала, что во втором дубле сидела за столом."}).outcome, "guess");
assert.equal(fixture({lie:"Инга утверждала, что не сидела за столом во втором дубле."}).outcome, "guess");
assert.equal(fixture({lie:"Инга говорила, что была за столом в момент падения в первом дубле."}).outcome, "guess");
assert.equal(fixture({lie:"Инга говорила, что во втором дубле за столом сидели Егор и Лев."}).outcome, "guess");
assert.equal(fixture({lie:"Инга утверждала, что во втором дубле стояла за столом."}).outcome, "guess");
assert.equal(fixture({lie:"У микрофона был другой голос."}).outcome, "guess");
assert.equal(row(fixture({proof:"На карточке «Аля» в первом дубле. Во втором за столом Егор и Лев. Двое сидели, третий толкнул Веру."}), "Дубль по"), 0);
assert.equal(row(fixture({proof:"Имя Аля мне знакомо. Во втором дубле кто-то встал."}), "Дубль по"), 0);
assert.equal(row(fixture({proof:"Аля потеряла семью, во втором дубле неразбериха."}), "Дубль по"), 0);
assert.equal(row(fixture({proof:"Первый дубль — число 10, во втором — «Аля» на табличке."}), "Дубль по"), 1);
assert.equal(row(fixture({proof:"Во втором дубле на карточке нет надписи «Аля»."}), "Дубль по"), 0);
assert.equal(row(fixture({why:"Вера утвердила полный список из десяти фамилий, сокращённый изготовил Лев."}), "Ответственность Веры"), 0);
assert.equal(row(fixture({why:"Может быть, Инга подписала перевод выплаты на лечение пяти пациентов."}), "Решение о семейной"), 0);
assert.equal(row(fixture({proof:"На общем плане двое остались за столом. Третий не толкал Веру."}), "У5"), 0);
assert.equal(row(fixture({proof:"На общем плане двое сидят за столом. Третий видел толчок Веры."}), "У5"), 0);
assert.equal(row(fixture({proof:"На общем плане двое сидят за столом. Третий мог толкнуть Веру."}), "У5"), 0);
assert.equal(fixture({proof:example.proof + " Егор не толкал Веру."}).points, 10);
assert.equal(row(fixture({proof:"Во втором дубле за столом Егор и Лев, но никто не толкал Веру."}), "У5"), 0);
assert.equal(row(fixture({proof:"На карточке «Аля» во втором дубле. По словам Льва, за столом Егор и Лев."}), "У6"), 0);
assert.equal(row(fixture({proof:"Карточка «Аля» во втором дубле. В первом за столом Егор и Лев."}), "У6"), 0);
assert.equal(row(fixture({proof:"Карточка «Аля» во втором дубле. На полосе Егор и Лев не сидели за столом."}), "У6"), 0);
assert.equal(fixture({proof:example.proof + " Егору это удалось: именно Егор толкнул Веру."}).outcome, "review");
assert.equal(fixture({lie:"Она пишет, что при повторной съёмке читала имена сидя за столом. Мы не верим ей."}).points, 10);
assert.equal(row(fixture({lie:"Она заявила, что за столом сидела во втором дубле. Мы ей верим."}), "Проверяемая ложь"), 0);
const attributed = "Редактор предложил версию «Карточка «АЛЯ» относится ко второму дублю. На общей камере двое остались за столом, третий гость толкнул Веру. На второй портретной полосе сидят Егор и Лев».";
const retracted = attributed + " Мы её отвергли.";
const rumorOnly = fixture({lie:"", why:"", proof:retracted + " Собственных доказательств у нас нет."});
assert.equal(rumorOnly.points, 2);
assert.equal(fixture({lie:"", why:"", proof:attributed}).points, 2);
assert.equal(fixture({proof:retracted + " Наша версия: в первом дубле Веру толкнул Лев."}).outcome, "review");
assert.equal(fixture({proof:"Редактор предложил версию «Виноват Лев Громов». Мы её отбросили. " + example.proof}).points, 10);
for (const who of ["Инга", "Егор", "Лев"]) {
  const text = "Между этими событиями возникла не объяснённая нами последовательность.";
  const unresolved = fixture({who, proof:text});
  assert.equal(unresolved.outcome, "review");
  assert.equal(unresolved.subject, {Инга:"inga", Егор:"egor", Лев:"lev"}[who]);
  assert.equal(unresolved.field, "proof");
  assert.equal(unresolved.points, null);
  assert.doesNotMatch(unresolved.clarification, /инга|второй|столом|учт|угадали|верное имя/iu);
}
const writtenAtTheTable = {
  who:"Это сделала Инга Ракитина.",
  lie:"Инга написала, будто при падении сидела за столом. Там Егор со Львом, она солгала о своём месте.",
  why:"Инга отдала семейную выплату на лечение выживших. Вера признала, что утвердила титры без Али.",
  proof:"На карточке АЛЯ. По листу съёмки её перевернули ко второму дублю. На общем плане в 00:42 двое остаются сидеть, третий гость у монитора толкает Веру. На портретном плане второго дубля за столом Егор и Лев. Значит, у Веры оставалась Инга.",
};
assert.equal(fixture(writtenAtTheTable).outcome,"solved");
assert.equal(fixture(writtenAtTheTable).points,10);
assert.equal(fixture({...writtenAtTheTable,who:"Мы обвиняем Егора."}).outcome,"review");
assert.equal(fixture({...writtenAtTheTable,who:"Мы обвиняем Егора."}).points,null);
assert.notEqual(fixture({...writtenAtTheTable,refs:["collage"]}).outcome,"solved");
const swappedCameras = example.proof.replace("На общем плане","На портретном плане").replace("На портретной полосе второго дубля","На общем плане второго дубля");
assert.notEqual(fixture({proof:swappedCameras}).outcome,"solved");
console.log(questions.length + " архивных запросов, " + verdicts.length + " вариантов обвинения и отдельные проверки доказательств, оценок и нейтрального уточнения.");
