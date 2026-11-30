// Локальный просмотр без входа: только в `npm run dev`, адрес …/melvl/?preview. Данные выдуманные, в базу ничего не пишется.
export const IS_PREVIEW = import.meta.env.DEV && new URLSearchParams(window.location.search).has('preview');
