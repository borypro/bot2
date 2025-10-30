import TelegramBot from 'node-telegram-bot-api';
import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import cron from 'node-cron';

const token = '8300027826:AAFVsrmVBPHInanaulCABbgnAYgzI8HcnRo';
const STATE_FILE = path.resolve('./data/state.json');

function makeReplyKeyboard(buttons, oneTime = false) {
    return {
        reply_markup: {
            keyboard: buttons.map(row => row.map(text => ({ text }))),
            resize_keyboard: true,
            one_time_keyboard: oneTime,
        }
    };
}

function makeInlineKeyboard(buttons) {
    return {
        reply_markup: {
            inline_keyboard: buttons
        }
    };
}

function removeKeyboard() {
    return {
        reply_markup: {
            remove_keyboard: true
        }
    };
}

function isValidTimeZone(tz) {
    try {
        if (!tz || typeof tz !== 'string') return false;
        if (!tz.includes('/')) return false;
        new Intl.DateTimeFormat(undefined, { timeZone: tz });
        return true;
    } catch {
        return false;
    }
}

function writeFileAtomic(file, dataStr) {
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, dataStr, 'utf8');
    fs.renameSync(tmp, file);
}

class FileDatabase {
    constructor() {
        this.jobs = new Map();
        this.content = this.init();
    }
    content = { users: {} };

    init() {
        const dir = path.dirname(STATE_FILE);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        if (!fs.existsSync(STATE_FILE)) writeFileAtomic(STATE_FILE, JSON.stringify({ users: {} }, null, 2));
        let str = '';
        try { str = fs.readFileSync(STATE_FILE, 'utf8'); } catch { str = ''; }
        if (!str || !str.trim().length) {
            const empty = { users: {} };
            writeFileAtomic(STATE_FILE, JSON.stringify(empty, null, 2));
            return empty;
        }
        try {
            const parsed = JSON.parse(str);
            if (!parsed.users || typeof parsed.users !== 'object') parsed.users = {};
            writeFileAtomic(STATE_FILE, JSON.stringify(parsed, null, 2));
            return parsed;
        } catch {
            const fallback = { users: {} };
            writeFileAtomic(STATE_FILE, JSON.stringify(fallback, null, 2));
            return fallback;
        }
    }

    sync() { writeFileAtomic(STATE_FILE, JSON.stringify(this.content, null, 2)); }

    addUserIfNotExists(id, user) {
        if (!this.content.users[id]) { this.content.users[id] = user; this.sync(); }
    }

    getUserById(id) { return this.content.users[id]; }

    updateUser(id, patch) {
        const prev = this.content.users[id] || {};
        const merged = {
            ...prev,
            ...patch,
            answers: { ...(prev.answers || {}), ...(patch.answers || {}) },
        };
        this.content.users[id] = merged;
        this.sync();
        return merged;
    }

    setDailyJob(userId, tz, jobFn) {
        const key = String(userId);
        const prev = this.jobs.get(key);
        if (prev) { try { prev.stop(); } catch {} this.jobs.delete(key); }
        if (!isValidTimeZone(tz)) return;
        const task = cron.schedule('0 7 * * *', jobFn, { timezone: tz });
        this.jobs.set(key, task);
    }
}

const db = new FileDatabase();
const bot = new TelegramBot(token, { polling: true });

const contactKeyboard = {
    reply_markup: {
        keyboard: [[{ text: '📱 Поделиться контактом', request_contact: true }]],
        resize_keyboard: true,
        one_time_keyboard: true,
    },
};

async function safeSend(chatId, method, ...args) {
    try {
        if (method === 'msg') return await bot.sendMessage(chatId, ...args);
        if (method === 'photo') return await bot.sendPhoto(chatId, ...args);
        if (method === 'video') return await bot.sendVideo(chatId, ...args);
        if (method === 'doc') return await bot.sendDocument(chatId, ...args);
    } catch (e) {
        console.error('send error', e);
    }
}

function scheduleDailyAt7(userId, tz) {
    if (!isValidTimeZone(tz)) return;
    db.setDailyJob(userId, tz, async () => {
        try {
            const u = db.getUserById(String(userId));
            if (!u) return;

            if (u.day === 1 && u.step === 6) {
                await safeSend(userId, 'msg', '🌅 Доброе утро! Давай посмотрим, сколько людей соприкоснулись с твоей мечтой ✨',
                    makeReplyKeyboard([['📊 Посмотреть статистику']], true));
                await safeSend(userId, 'msg', '📋 Инструкция:\n1️⃣ Зайди в VK и открой свой пост\n2️⃣ Нажми на статистику\n3️⃣ Сделай скриншот 📸\n4️⃣ Отправь сюда');
            }

            if (u.day > 7 && !u.answers?.paid) {
                await safeSend(userId, 'msg', '🚀 Готов активироваться? Перейди по ссылке и заверши оплату 💳',
                    makeReplyKeyboard([['💰 Перейти к оплате']], true));
            }
        } catch (e) { console.error('cron error', e); }
    });
}

for (const uid of Object.keys(db.content.users)) {
    const u = db.content.users[uid];
    if (u?.tz && isValidTimeZone(u.tz)) scheduleDailyAt7(uid, u.tz);
}


async function askIntro(chatId) {
    await safeSend(chatId, 'msg', '👋 Привет, я Аня! Я такая же как и ты. Также хочу счастья, любви 💕\n\nДавай этот путь пройдем вместе! 🤝',
        makeReplyKeyboard([['🌟 Давай знакомиться!']], true));
}

async function askContact(chatId) {
    await safeSend(chatId, 'msg', '📱 Поделись контактом — просто нажми кнопку ниже 👇', contactKeyboard);
}

async function askName(chatId) {
    await safeSend(chatId, 'msg', '✨ Как тебя зовут? 📝', makeReplyKeyboard([['⏭ Пропустить']], true));
}

async function askAge(chatId) {
    await safeSend(chatId, 'msg', '🎂 Сколько тебе лет?', makeReplyKeyboard([['⏭ Пропустить']], true));
}

async function askJob(chatId) {
    await safeSend(chatId, 'msg', '💼 Чем занимаешься?', makeReplyKeyboard([['⏭ Пропустить']], true));
}

async function askTimezone(chatId) {
    await safeSend(chatId, 'msg', '🌍 Укажи свой часовой пояс в формате IANA\n\n📍 Например: Europe/Moscow\n\n⏰ Это нужно, чтобы писать тебе утром в 07:00 по твоему времени',
        makeReplyKeyboard([['🇷🇺 Europe/Moscow', '🇺🇦 Europe/Kiev'], ['🇰🇿 Asia/Almaty', '⏭ Пропустить']], true));
}

async function saveTimezone(user, text, chatId) {
    const raw = String(text ?? '').trim();
    if (!raw.includes('/')) return false;
    const tz = raw.replace(/\s+/g, '');
    if (!isValidTimeZone(tz)) return false;
    const userId = user?.from?.id?.toString?.() || user?.id || user?.userId || user?.telegramId || chatId;
    if (!userId) return false;
    db.updateUser(userId, { tz });
    scheduleDailyAt7(userId, tz);
    return true;
}


async function day1_stage1_collectProfile(user) {
    await askIntro(user.from.id);
    await askName(user.from.id);
    await askAge(user.from.id);
    await askJob(user.from.id);
    await askContact(user.from.id);
    db.updateUser(user.from.id.toString(), { day: 1, step: 2 });
}

async function day1_stage2_motivation(user) {
    await safeSend(user.from.id, 'msg', '🎥 Видео «Какая точка Б» (заглушка: ссылка или файл недоступны)\n\n📸 Посмотри и отправь своё любимое фото!',
        makeReplyKeyboard([['📷 Отправить фото']], true));
    db.updateUser(user.from.id.toString(), { day: 1, step: 3 });
}

async function day1_stage2_onPhoto(msg, user) {
    if (!msg.photo?.length) return safeSend(user.from.id, 'msg', '📸 Пришли фото одним сообщением',
        makeReplyKeyboard([['📷 Попробовать снова']], true));
    const fileId = msg.photo[msg.photo.length - 1].file_id;
    db.updateUser(user.from.id.toString(), { answers: { ...(user.answers || {}), day1_favPhotoId: fileId } });
    await safeSend(user.from.id, 'photo', fileId, {
        caption: '✅ Фото получено! Обрабатываю... 🎨',
        ...makeReplyKeyboard([['➡️ Дальше']], true)
    });
    db.updateUser(user.from.id.toString(), { step: 4 });
}

async function day1_stage3_comfyStub(user) {
    const photoId = user.answers?.day1_favPhotoId;
    if (!photoId) {
        await safeSend(user.from.id, 'msg', '❌ Не найдено фото для обработки',
            makeReplyKeyboard([['📷 Прислать фото снова']], true));
        return;
    }
    await safeSend(user.from.id, 'msg', '🎨 Обрабатываю фото (заглушка вместо ComfyUI)... ✨ Готово!',
        makeReplyKeyboard([['🖼 Посмотреть результат']], true));
    await safeSend(user.from.id, 'photo', photoId, { caption: '🎭 Результат художественной стилизации (заглушка)' });
    db.updateUser(user.from.id.toString(), { step: 5 });
}

async function day1_stage4_inspire(user) {
    await safeSend(user.from.id, 'msg', '🎥 Видео «Тайланд/Дом/Машина/Семья» (заглушка)');
    await safeSend(user.from.id, 'msg', '🔥 Ты же не хочешь жить по шаблону?\n\n💭 А что именно зажигает твою душу?\n\n🌈 Давай создадим СВОЮ ЖИЗНЬ МЕЧТЫ!\n\n📝 Опиши свою «точку Б» одним сообщением - чем конкретнее, тем быстрее попадёшь в свою реальность ✨',
        makeReplyKeyboard([['✍️ Описать мечту']], true));
    db.updateUser(user.from.id.toString(), { step: 6 });
}

async function day1_stage4_onPointB(msg, user) {
    const text = (msg.text || '').trim();
    if (!text || text === '✍️ Описать мечту') {
        return safeSend(user.from.id, 'msg', '💭 Опиши свою мечту текстом - что именно зажигает твою душу?',
            removeKeyboard());
    }
    db.updateUser(user.from.id.toString(), { answers: { ...(user.answers || {}), day1_pointB: text } });
    await safeSend(user.from.id, 'msg', '🎉 Супер! Сохранила твою «точку Б»\n\n🚀 Теперь время действий!',
        makeReplyKeyboard([['🎯 Готов к действиям!']], true));

    await safeSend(user.from.id, 'msg', '📱 Выложи в своём VK фото/пост о своей мечте\n\n✅ Напиши «Готово», когда опубликуешь\n\n📊 Завтра пришлёшь скрин статистики',
        makeReplyKeyboard([['✅ Готово!', '❓ Нужна помощь']], true));
    db.updateUser(user.from.id.toString(), { step: 7 });
}

async function day1_stage6_onReadyOrScreenshot(msg, user) {
    const text = (msg.text || '').trim();

    if (msg.photo?.length) {
        const fileId = msg.photo[msg.photo.length - 1].file_id;
        db.updateUser(user.from.id.toString(), { answers: { ...(user.answers || {}), day1_vkStatsShotId: fileId } });
        await safeSend(user.from.id, 'msg', '📊 Принято! По скрину вижу просмотров: 123 (заглушка)\n\n🎉 Переходим к Дню 2!',
            makeReplyKeyboard([['🚀 День 2']], true));
        db.updateUser(user.from.id.toString(), { day: 2, step: 1 });
        return;
    }

    if (/готово/i.test(text)) {
        await safeSend(user.from.id, 'msg', '🎉 Отлично! Утром посмотрим статистику\n\n📸 Пришли скрин как фото',
            makeReplyKeyboard([['📊 Отправлю скрин утром']], true));
        if (!user.tz) await askTimezone(user.from.id);
        return;
    }

    if (/помощь/i.test(text)) {
        await safeSend(user.from.id, 'msg', '💡 Инструкция по VK:\n\n1️⃣ Открой VK\n2️⃣ Создай пост о своей мечте\n3️⃣ Добавь фото или текст\n4️⃣ Опубликуй\n5️⃣ Нажми «Готово»',
            makeReplyKeyboard([['✅ Готово!', '📞 Ещё помощь']], true));
        return;
    }

    await safeSend(user.from.id, 'msg', '📝 Напиши «Готово» после публикации\n\n📸 Затем пришли скрин статистики как фото',
        makeReplyKeyboard([['✅ Готово!', '❓ Нужна помощь']], true));
    if (!user.tz) await askTimezone(user.from.id);
}

async function day2_stage1_support(user) {
    await safeSend(user.from.id, 'msg', '🎉 Ты сделал действие — это круто!\n\n⚡ Результаты приходят только от действий!',
        makeReplyKeyboard([['💪 Продолжаем!']], true));
    db.updateUser(user.from.id.toString(), { day: 2, step: 2 });
}

async function day2_stage2_selfEntry(user) {
    await safeSend(user.from.id, 'msg', '🤔 Время важных вопросов:\n\n❓ От кого ты ждёшь разрешение жить твоей жизнью?\n❓ Что меня держит в старой жизни?\n❓ Ты выбираешь это отпустить?\n\n💭 Ответь одним сообщением',
        makeReplyKeyboard([['💬 Готов ответить']], true));
    db.updateUser(user.from.id.toString(), { step: 2 });
}

async function day2_stage2_onAnswer(msg, user) {
    const txt = (msg.text || '').trim();
    if (!txt || txt === '💬 Готов ответить') {
        return safeSend(user.from.id, 'msg', '💭 Напиши свой искренний ответ на вопросы выше', removeKeyboard());
    }
    db.updateUser(user.from.id.toString(), { answers: { ...(user.answers || {}), day2_self: txt }, step: 3 });
    await safeSend(user.from.id, 'msg', '✅ Записала. Переходим дальше 🚀',
        makeReplyKeyboard([['➡️ Дальше']], true));
}

async function day2_stage3_gameEntry(user) {
    const today = new Date().toLocaleDateString();
    await safeSend(user.from.id, 'msg', `🎮 Сейчас сделаем игровую форму!\n\n📦 Основной багаж будет во 2-м месяце\n\n🎯 Но жизнь идёт сейчас — давай кайфанем сейчас!\n\n✨ Сегодня самое лучшее — ${today}\n\n📸 Кидай свою фотку и получишь сюрприз!`,
        makeReplyKeyboard([['📷 Отправить фото', '🎁 Какой сюрприз?']], true));
    db.updateUser(user.from.id.toString(), { step: 3 });
}

async function day2_stage3_onPhoto(msg, user) {
    if (!msg.photo?.length) {
        return safeSend(user.from.id, 'msg', '📸 Пришли фото одним сообщением для сюрприза!',
            makeReplyKeyboard([['📷 Отправить фото']], true));
    }
    const fileId = msg.photo[msg.photo.length - 1].file_id;
    await safeSend(user.from.id, 'photo', fileId, {
        caption: '🖼 Рамка "Я выбираю себя" — заглушка. Готово! ✨',
        ...makeReplyKeyboard([['🎉 Супер!', '💾 Сохранить']], true)
    });
    db.updateUser(user.from.id.toString(), { step: 4 });
}

async function day2_stage4_support(user) {
    await safeSend(user.from.id, 'msg', '📱 Поставь это на заставку телефона\n\n🌅 Завтра продолжим!',
        makeReplyKeyboard([['✅ Поставил заставку', '📞 День 3']], true));
    db.updateUser(user.from.id.toString(), { day: 3, step: 1 });
}

async function day3_stage1_video(user) {
    await safeSend(user.from.id, 'msg', '🎥 Видео-сообщение: Экология, дефицит жизни/смерти (заглушка)\n\n⏰ Ставлю таймер на просмотр',
        makeReplyKeyboard([['▶️ Смотреть видео', '⏭ Пропустить']], true));
    db.updateUser(user.from.id.toString(), { day: 3, step: 2 });
}

async function day3_stage2_link(user) {
    await safeSend(user.from.id, 'msg', '🌿 Сайт-прослойка (1 порошок/2 порошок)\n\n🏠 На странице кнопка: «Вступить в клуб людей, которые заботятся о своём доме»\n\n📝 → регистрация в Гринвей\n\n✅ Ничего не обязывает',
        makeReplyKeyboard([['🌱 Вступить в клуб', '❓ Подробнее']], true));
    await safeSend(user.from.id, 'msg', '🆔 Когда будешь готов — пришли сюда свой ID',
        makeReplyKeyboard([['📝 Отправить ID']], true));
    db.updateUser(user.from.id.toString(), { step: 2 });
}

async function day3_stage2_onId(msg, user) {
    const txt = (msg.text || '').trim();
    if (!txt || txt === '📝 Отправить ID') {
        return safeSend(user.from.id, 'msg', '🆔 Пришли свой ID из Гринвей текстом', removeKeyboard());
    }
    db.updateUser(user.from.id.toString(), { answers: { ...(user.answers || {}), greenwayId: txt }, step: 3 });
    await safeSend(user.from.id, 'msg', '✅ ID принят и сохранён!',
        makeReplyKeyboard([['🎉 Отлично!']], true));
}

async function day3_stage3_calendar(user) {
    await safeSend(user.from.id, 'msg', '🎁 Супер! Запланируй время на пятницу\n\n✨ Мы подготовили для тебя сюрприз!',
        makeReplyKeyboard([['📅 Запланировал', '❓ Что за сюрприз?']], true));
    db.updateUser(user.from.id.toString(), { day: 4, step: 1 });
}

async function day4_stage1_energy(user) {
    await safeSend(user.from.id, 'msg', '👋 Привет! Продолжаем идти к твоим мечтам 🎯\n\n⚡ Энергия для движения вырабатывается телом в действии\n\n💫 Напиши, от чего ты получаешь энергию?',
        makeReplyKeyboard([['💪 Ответить']], true));
    db.updateUser(user.from.id.toString(), { day: 4, step: 1 });
}

async function day4_stage1_onAnswer(msg, user) {
    const txt = (msg.text || '').trim();
    if (!txt || txt === '💪 Ответить') {
        return safeSend(user.from.id, 'msg', '⚡ От чего ты получаешь энергию? Напиши честно!', removeKeyboard());
    }
    db.updateUser(user.from.id.toString(), { answers: { ...(user.answers || {}), day4_energy: txt }, step: 2 });
}

async function day4_stage2_like(user) {
    await safeSend(user.from.id, 'msg', '🎥 Видео: «Покайфуем прямо сейчас?» (заглушка)\n\n😍 Что тебе нравится? Ответь сообщением',
        makeReplyKeyboard([['💝 Ответить']], true));
    db.updateUser(user.from.id.toString(), { step: 2 });
}

async function day4_stage2_onAnswer(msg, user) {
    const txt = (msg.text || '').trim();
    if (!txt || txt === '💝 Ответить') {
        return safeSend(user.from.id, 'msg', '😍 Что тебе нравится больше всего?', removeKeyboard());
    }
    db.updateUser(user.from.id.toString(), { answers: { ...(user.answers || {}), day4_like: txt }, step: 3 });
}

async function day4_stage3_remind(user) {
    await safeSend(user.from.id, 'msg', '📅 Ты же помнишь о завтра?\n\n🌅 Напишу тебе в 07:00!',
        makeReplyKeyboard([['✅ Помню', '⏰ Изменить время']], true));
    db.updateUser(user.from.id.toString(), { day: 5, step: 1 });
}


async function day5_stage1_agreement(user) {
    await safeSend(user.from.id, 'msg', '📄 Шаблон соглашения (PDF) — заглушка: https://example.com/agreement.pdf');
    await safeSend(user.from.id, 'msg', '📝 Текст: "Я в ответе за свои действия и бездействия... Я выбираю жизнь в кайф!"\n\n✍️ Напиши: Подписал/Подписала',
        makeInlineKeyboard([
            [{ text: '✅ Подписал', callback_data: 'signed_yes' }, { text: '✅ Подписала', callback_data: 'signed_yes' }],
            [{ text: '❌ Не готов', callback_data: 'signed_no' }]
        ]));
    db.updateUser(user.from.id.toString(), { day: 5, step: 1 });
}

async function day5_stage1_onSign(msg, user) {
    const ok = /подписал|подписала|да/i.test(msg.text || '');
    if (ok) {
        db.updateUser(user.from.id.toString(), { answers: { ...(user.answers || {}), day5_signed: true }, day: 6, step: 1 });
        await safeSend(user.from.id, 'msg', '🎉 Отлично! Двигаемся дальше 🚀',
            makeReplyKeyboard([['➡️ Дальше']], true));
    } else {
        db.updateUser(user.from.id.toString(), { answers: { ...(user.answers || {}), day5_signed: false } });
        await safeSend(user.from.id, 'msg', '📝 Нужна отметка о подписании для перехода',
            makeReplyKeyboard([['✍️ Попробовать снова']], true));
    }
}


async function day6_stage1_materials(user) {
    await safeSend(user.from.id, 'msg', '📋 У тебя есть список, время...\n\n🎬 Жду от тебя аудио/видео/фото\n\n🤫 Это никто не услышит\n\n📅 Через полгода посмотрим прогресс',
        makeReplyKeyboard([['📷 Фото', '🎥 Видео'], ['🎙 Аудио', '📄 Документ']], true));
    db.updateUser(user.from.id.toString(), { day: 6, step: 1 });
}

async function day6_stage1_onMedia(msg, user) {
    const ids = [];
    if (msg.photo?.length) ids.push(msg.photo[msg.photo.length - 1].file_id);
    if (msg.video) ids.push(msg.video.file_id);
    if (msg.document) ids.push(msg.document.file_id);
    const prev = user.answers?.day6_media?.fileIds || [];
    db.updateUser(user.from.id.toString(), { answers: { ...(user.answers || {}), day6_media: { fileIds: [...prev, ...ids] } }, step: 2 });
    await safeSend(user.from.id, 'msg', '💾 Материалы сохранены!\n\n📝 Напиши: Дальше',
        makeReplyKeyboard([['➡️ Дальше']], true));
}

async function day6_stage2_gifts(user) {
    await safeSend(user.from.id, 'msg', '🎁 Вот подарки, если хочешь — воспользуйся\n\n🤷‍♀️ Если нет — идём дальше',
        makeReplyKeyboard([['🎁 Посмотреть подарки', '➡️ Дальше']], true));
    db.updateUser(user.from.id.toString(), { step: 2 });
}

async function day6_stage2_onNext(msg, user) {
    if (!/дальше/i.test(msg.text || '')) {
        return safeSend(user.from.id, 'msg', '➡️ Нажми «Дальше», чтобы перейти',
            makeReplyKeyboard([['➡️ Дальше']], true));
    }
    db.updateUser(user.from.id.toString(), { day: 7, step: 1 });
    await safeSend(user.from.id, 'msg', '🎉 Переходим к Дню 7!',
        makeReplyKeyboard([['🚀 День 7']], true));
}


async function day7_stage1_start(user) {
    await safeSend(user.from.id, 'msg', '🎮 Игра только начинается!\n\n📅 Полгода маленькими шагами\n\n🛒 Сделай заказ — скинь номер заказа',
        makeReplyKeyboard([['🛒 Сделать заказ', '📝 Отправить номер']], true));
    db.updateUser(user.from.id.toString(), { day: 7, step: 1 });
}

async function day7_stage1_onOrder(msg, user) {
    const txt = (msg.text || '').trim();
    if (!txt || txt === '📝 Отправить номер') {
        return safeSend(user.from.id, 'msg', '🔢 Пришли номер заказа текстом', removeKeyboard());
    }
    db.updateUser(user.from.id.toString(), { answers: { ...(user.answers || {}), day7_orderId: txt }, step: 2 });
    await safeSend(user.from.id, 'msg', '✅ Номер заказа принят\n\n🔍 Проверю оплату позже',
        makeReplyKeyboard([['💳 Проверить оплату']], true));
}

async function day7_stage2_intro(user) {
    await safeSend(user.from.id, 'msg', '💰 Следующая неделя — деньги и профессия 📈',
        makeReplyKeyboard([['💼 К следующей неделе']], true));

    db.updateUser(user.from.id.toString(), { day: 8, step: 0 });
}


bot.on('callback_query', async (callbackQuery) => {
    const msg = callbackQuery.message;
    const data = callbackQuery.data;
    const userId = callbackQuery.from.id.toString();
    const user = db.getUserById(userId);

    await bot.answerCallbackQuery(callbackQuery.id);

    if (data === 'signed_yes') {
        db.updateUser(userId, { answers: { ...(user.answers || {}), day5_signed: true }, day: 6, step: 1 });
        await safeSend(msg.chat.id, 'msg', '🎉 Отлично! Двигаемся дальше 🚀',
            makeReplyKeyboard([['➡️ Дальше']], true));
    } else if (data === 'signed_no') {
        db.updateUser(userId, { answers: { ...(user.answers || {}), day5_signed: false } });
        await safeSend(msg.chat.id, 'msg', '📝 Нужна отметка о подписании для перехода',
            makeReplyKeyboard([['✍️ Попробовать снова']], true));
    }
});


bot.on('contact', async (msg) => {
    const userId = msg.from.id.toString();
    let user = db.getUserById(userId);
    if (!user) {
        user = { from: msg.from, chat: msg.chat, step: 1, day: 1, tz: null, answers: {} };
        db.addUserIfNotExists(userId, user);
    }
    db.updateUser(userId, { contact: msg.contact, step: Math.max(2, user.step || 1) });
    await safeSend(msg.chat.id, 'msg', `✅ Спасибо! Контакт получен: ${msg.contact.phone_number} 📞`,
        makeReplyKeyboard([['🚀 Продолжаем!']], true));
});


bot.on('message', async (msg) => {
    try {
        if (msg.contact) return;

        const userId = msg.from.id.toString();
        let user = db.getUserById(userId);
        if (!user) {
            user = { from: msg.from, chat: msg.chat, step: 1, day: 1, tz: null, answers: {} };
            db.addUserIfNotExists(userId, user);
            return;
        }

        const text = (msg.text || '').trim();


        if (!user.tz && text && (text.includes('/') || text === '⏭ Пропустить')) {
            if (text === '⏭ Пропустить') {
                await safeSend(user.from.id, 'msg', '⏭ Пропускаем настройку времени\n\n🚀 Продолжаем!',
                    makeReplyKeyboard([['➡️ Дальше']], true));
                user = db.getUserById(userId);
            } else {
                const ok = await saveTimezone(user, text, msg.chat.id);
                if (ok) {
                    await safeSend(user.from.id, 'msg', '✅ Часовой пояс сохранён\n\n🚀 Продолжим!',
                        makeReplyKeyboard([['➡️ Дальше']], true));
                    user = db.getUserById(userId);
                } else {
                    await safeSend(user.from.id, 'msg', '❌ Неверный формат\n\n📍 Попробуй снова: Europe/Moscow',
                        makeReplyKeyboard([['🇷🇺 Europe/Moscow']], true));
                }
            }
        }

        if (user.day === 1 && user.step === 1) { await day1_stage1_collectProfile(user); return; }

        if (user.day === 1 && user.step === 2) {

            if (!user.name) {
                if (!text || text === '⏭ Пропустить') {
                    const name = text === '⏭ Пропустить' ? 'Друг' : text;
                    user = db.updateUser(userId, { name });
                    await safeSend(user.from.id, 'msg', `✨ Приятно познакомиться, ${name}! 🤝`,
                        makeReplyKeyboard([['🎂 Указать возраст']], true));
                    await askAge(user.from.id);
                    return;
                } else {
                    user = db.updateUser(userId, { name: text });
                    await safeSend(user.from.id, 'msg', `✨ Приятно познакомиться, ${text}! 🤝`,
                        makeReplyKeyboard([['🎂 Указать возраст']], true));
                    await askAge(user.from.id);
                    return;
                }
            }
            if (!user.age) {
                if (text === '⏭ Пропустить') {
                    user = db.updateUser(userId, { age: 25 });
                    await askJob(user.from.id);
                    return;
                }
                const age = Number(String(text).replace(/[^\d]/g, ''));
                if (!age || age < 1 || age > 120) {
                    await safeSend(user.from.id, 'msg', '🎂 Укажи возраст числом от 1 до 120',
                        makeReplyKeyboard([['⏭ Пропустить']], true));
                    return;
                }
                user = db.updateUser(userId, { age });
                await safeSend(user.from.id, 'msg', `🎂 ${age} — отличный возраст! ✨`,
                    makeReplyKeyboard([['💼 Указать работу']], true));
                await askJob(user.from.id);
                return;
            }
            if (!user.job) {
                const job = text === '⏭ Пропустить' ? 'В поиске себя' : text;
                if (!text) { await askJob(user.from.id); return; }
                user = db.updateUser(userId, { job });
                await safeSend(user.from.id, 'msg', `🌟 Рада знакомству, ${user.name || 'друг'}!\n\n🎂 Тебе ${user.age}\n💼 И ты занимаешься: ${user.job}\n\n🚀 Теперь к делу!`,
                    makeReplyKeyboard([['🎯 Поехали!']], true));
                await day1_stage2_motivation(db.getUserById(userId));
                return;
            }
            await day1_stage2_motivation(db.getUserById(userId));
            return;
        }

        if (user.day === 1 && user.step === 3) {
            if (msg.photo?.length) return day1_stage2_onPhoto(msg, db.getUserById(userId));
            await day1_stage2_motivation(db.getUserById(userId));
            return;
        }

        if (user.day === 1 && user.step === 4) { await day1_stage3_comfyStub(db.getUserById(userId)); return; }
        if (user.day === 1 && user.step === 5) { await day1_stage4_inspire(db.getUserById(userId)); return; }
        if (user.day === 1 && user.step === 6) {
            if (text) return day1_stage4_onPointB(msg, db.getUserById(userId));
            await day1_stage4_inspire(db.getUserById(userId));
            return;
        }
        if (user.day === 1 && user.step === 7) {
            return day1_stage6_onReadyOrScreenshot(msg, db.getUserById(userId));
        }


        if (user.day === 2 && user.step === 1) { await day2_stage1_support(db.getUserById(userId)); return; }
        if (user.day === 2 && user.step === 2 && !user.answers?.day2_self) {
            if (text) return day2_stage2_onAnswer(msg, db.getUserById(userId));
            await day2_stage2_selfEntry(db.getUserById(userId));
            return;
        }
        if (user.day === 2 && user.step === 3) {
            if (msg.photo?.length) return day2_stage3_onPhoto(msg, db.getUserById(userId));
            if (text === '🎁 Какой сюрприз?') {
                await safeSend(user.from.id, 'msg', '🎁 Сюрприз — красивая рамка с твоим фото!\n\n📸 Пришли фото, чтобы получить!',
                    makeReplyKeyboard([['📷 Отправить фото']], true));
                return;
            }
            await day2_stage3_gameEntry(db.getUserById(userId));
            return;
        }
        if (user.day === 2 && user.step === 4) { await day2_stage4_support(db.getUserById(userId)); return; }


        if (user.day === 3 && user.step === 1) { await day3_stage1_video(db.getUserById(userId)); return; }
        if (user.day === 3 && user.step === 2 && !user.answers?.greenwayId) {
            if (text) return day3_stage2_onId(msg, db.getUserById(userId));
            await day3_stage2_link(db.getUserById(userId));
            return;
        }
        if (user.day === 3 && user.step === 3) { await day3_stage3_calendar(db.getUserById(userId)); return; }


        if (user.day === 4 && user.step === 1 && !user.answers?.day4_energy) {
            if (text) return day4_stage1_onAnswer(msg, db.getUserById(userId));
            await day4_stage1_energy(db.getUserById(userId));
            return;
        }
        if (user.day === 4 && user.step === 2 && !user.answers?.day4_like) {
            if (text) return day4_stage2_onAnswer(msg, db.getUserById(userId));
            await day4_stage2_like(db.getUserById(userId));
            return;
        }
        if (user.day === 4 && user.step === 3) { await day4_stage3_remind(db.getUserById(userId)); return; }


        if (user.day === 5 && user.step === 1) {
            if (text) return day5_stage1_onSign(msg, db.getUserById(userId));
            await day5_stage1_agreement(db.getUserById(userId));
            return;
        }


        if (user.day === 6 && user.step === 1) {
            if (msg.photo || msg.video || msg.document) return day6_stage1_onMedia(msg, db.getUserById(userId));
            await day6_stage1_materials(db.getUserById(userId));
            return;
        }
        if (user.day === 6 && user.step === 2) {
            if (text) return day6_stage2_onNext(msg, db.getUserById(userId));
            await day6_stage2_gifts(db.getUserById(userId));
            return;
        }


        if (user.day === 7 && user.step === 1 && !user.answers?.day7_orderId) {
            if (text) return day7_stage1_onOrder(msg, db.getUserById(userId));
            await day7_stage1_start(db.getUserById(userId));
            return;
        }
        if (user.day === 7 && user.step === 2) { await day7_stage2_intro(db.getUserById(userId)); return; }

        if (!user.tz) { await askTimezone(user.from.id); return; }

        await safeSend(user.from.id, 'msg', '🚀 Продолжаем по плану!\n\n💬 Напиши любое сообщение, чтобы перейти к следующему шагу',
            makeReplyKeyboard([['➡️ Следующий шаг']], true));
    } catch (e) {
        console.error('message handler error', e);
    }
});

bot.onText(/\/start/, async (msg) => {
    const userId = msg.from.id.toString();
    let user = db.getUserById(userId);
    if (!user) {
        user = { from: msg.from, chat: msg.chat, step: 1, day: 1, tz: null, answers: {} };
        db.addUserIfNotExists(userId, user);
    }

    await safeSend(msg.chat.id, 'msg', '🌟 Добро пожаловать!\n\n🚀 Начинаем твой путь к мечте!',
        makeReplyKeyboard([['🎯 Начать путешествие!']], true));

    await askIntro(user.from.id);
    await askContact(user.from.id);

    db.updateUser(userId, { day: 1, step: 2 });
});

bot.on('polling_error', (err) => {
    console.error('polling_error', err);
});

console.log('🤖 Бот запущен и готов к работе! ✨');