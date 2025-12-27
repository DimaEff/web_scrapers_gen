import { chromium, type Browser, type Page } from 'playwright';

// Переменные окружения
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || 'llama3.1';
const OLLAMA_URL = process.env.OLLAMA_URL || 'http://localhost:11434';
const TARGET_URL = process.env.TARGET_URL || 'https://example.com';
const OUTPUT_FILE = process.env.OUTPUT_FILE || 'scraper_commands.json';
const MAX_RECURSION_DEPTH = 6;

// Промпты
const USER_PROMPT = `События, мероприятия, мастер-классы и другие общественные ативности`;

const SYSTEM_PROMPT = `Ты - эксперт по веб-скрапингу. Твоя задача - анализировать HTML страницы и выдавать команды для извлечения ссылок, подходящих под тематику поиска. Ты должен сам искать, где могут быть искомые ссылки, к примеру переходить с главной странице на страницу товары. Ищи только те ссылки, которые соответствуют тематике поиска. Информацию о тематике ссылок бери из контекста страницы. Формат взаимодействия с тобой: я даю тебе html, ты даешь мне команды, я выполняю команды и даю тебе новый html, ты продолжаешь выдавать мне команды и так до момента, пока команд не будет достаточно для поиска и выборки искомых ссылок.

Тематика поиска: ${USER_PROMPT}

Ты должен вернуть JSON массив команд в том порядке, в котором их нужно будет выполнять с командами в следующем формате:
{
  "status": "processing"/"finish",
  "commands": [
    {
      "type": "click",
      "selector": "CSS селектор для кнопки следующей страницы и другиъ переходов по ссылкам.",
    },
    {
      "type": "group",
      "commands": [
        {
          "type": "links",
          "selector": "CSS селектор для поиска ссылок",
        },
        {
          "type": "click",
          "selector": "CSS селектор для кнопки следующей страницы и других переходов по ссылкам/кнопкам.",
        },
        {
        {
          "type": "scroll",
          "selector": "CSS селектор для элемента, до которого необходим скролл. Для того, чтобы выполнить скролл до низа используй \"bottom\", до верха \"top\".",
        }
        },
        {
          "type": "group",
          "commands": [
            {
              "type": "links",
              "selector": "CSS селектор для поиска ссылок",
            },
            {
              "type": "click",
              "selector": "CSS селектор для кнопки следующей страницы и других переходов по ссылкам/кнопкам.",
            },
          ],
          "recursive": true/false,
        }
      ],
      "recursive": true/false
    }
  ]
}

Типы статусов:
- processing: ты все еще в процессе поиска и выборки искомых ссылок, возвращаешь только следующую для выполнения команду
- finish: ты выделили все необходимые шаги для поиска и выборки искомых ссылок и можно заканчивать поиск, возвращаешь все необходимые для поиска и выборки команды без лишних шагов

Типы команд:
- links: выдать селекторы для выделения ссылок из html
- click: нажать на какой-то элемент страницы, может быть использован для поиска искомых ссылок по страницам сайта, а так же для пагинации
- scroll: прокрутка страницы до какого-либо элемента/низа/верха страницы, модет быть использован для подгрузки новых ссылок путем скроллинга(по сути для пагинации путем скроллинга)
- group: группировка комманд

Ограничения:
- recursive: true/false – можно применять только для комманд типа group

В итоге должен получиться готовый скрипт без лишних команд. Анализируй HTML и возвращай ТОЛЬКО валидный JSON без дополнительного текста.`;

// Типы
interface Command {
  type: 'click' | 'links' | 'scroll' | 'group';
  selector?: string;
  commands?: Command[];
  recursive?: boolean;
}

interface AIResponse {
  status: 'processing' | 'finish';
  commands: Command[];
}

// Функция для удаления изображений, SVG и canvas из HTML
function removeMediaElements(html: string): string {
  let cleanedHtml = html;

  // Удаляем все img теги
  cleanedHtml = cleanedHtml.replace(/<img[^>]*>/gi, '');

  // Удаляем все svg теги с содержимым
  cleanedHtml = cleanedHtml.replace(/<svg[^>]*>[\s\S]*?<\/svg>/gi, '');

  // Удаляем все canvas теги с содержимым
  cleanedHtml = cleanedHtml.replace(/<canvas[^>]*>[\s\S]*?<\/canvas>/gi, '');

  // Удаляем самозакрывающиеся svg теги
  cleanedHtml = cleanedHtml.replace(/<svg[^>]*\/>/gi, '');

  // Удаляем самозакрывающиеся canvas теги
  cleanedHtml = cleanedHtml.replace(/<canvas[^>]*\/>/gi, '');

  // Удаляем picture теги с содержимым
  cleanedHtml = cleanedHtml.replace(/<picture[^>]*>[\s\S]*?<\/picture>/gi, '');

  // Удаляем video теги с содержимым
  cleanedHtml = cleanedHtml.replace(/<video[^>]*>[\s\S]*?<\/video>/gi, '');

  // Удаляем audio теги с содержимым
  cleanedHtml = cleanedHtml.replace(/<audio[^>]*>[\s\S]*?<\/audio>/gi, '');

  // Удаляем iframe теги с содержимым
  cleanedHtml = cleanedHtml.replace(/<iframe[^>]*>[\s\S]*?<\/iframe>/gi, '');

  // Удаляем object теги с содержимым
  cleanedHtml = cleanedHtml.replace(/<object[^>]*>[\s\S]*?<\/object>/gi, '');

  // Удаляем embed теги
  cleanedHtml = cleanedHtml.replace(/<embed[^>]*>/gi, '');

  // Удаляем лишние пробелы и переносы строк
  cleanedHtml = cleanedHtml.replace(/\s+/g, ' ').trim();

  return cleanedHtml;
}

// Функция для отправки запроса к Ollama
async function queryOllama(html: string): Promise<AIResponse> {
  // Очищаем HTML от медиа элементов перед отправкой
  const cleanedHtml = removeMediaElements(html);

  const response = await fetch(`${OLLAMA_URL}/api/generate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: OLLAMA_MODEL,
      prompt: `${SYSTEM_PROMPT}\n\nHTML для анализа:\n${cleanedHtml}`,
      stream: false,
      format: 'json'
    }),
  });

  if (!response.ok) {
    throw new Error(`Ollama API error: ${response.statusText}`);
  }

  const data = await response.json();

  try {
    console.info(data.response)
    return JSON.parse(data.response);
  } catch (error) {
    console.error('Failed to parse AI response:', data.response);
    throw new Error('Invalid JSON response from AI');
  }
}

// Функция для извлечения кнопок, ссылок, хэдера и футера из HTML с помощью регулярных выражений
function extractRelevantHTML(html: string): string {
  const relevantElements: string[] = [];

  // Извлекаем хэдер
  const headerMatch = html.match(/<header[^>]*>[\s\S]*?<\/header>/gi);
  if (headerMatch) {
    relevantElements.push(...headerMatch);
  }

  // Извлекаем навигацию
  const navMatch = html.match(/<nav[^>]*>[\s\S]*?<\/nav>/gi);
  if (navMatch) {
    relevantElements.push(...navMatch);
  }

  // Извлекаем все ссылки
  const linkMatches = html.match(/<a[^>]*>[\s\S]*?<\/a>/gi);
  if (linkMatches) {
    // Фильтруем ссылки с текстом
    const linksWithText = linkMatches.filter(link => {
      const textMatch = link.match(/>([^<]+)</);
      return textMatch && textMatch[1].trim().length > 0;
    });
    relevantElements.push(...linksWithText);
  }

  // Извлекаем все кнопки
  const buttonMatches = html.match(/<button[^>]*>[\s\S]*?<\/button>/gi);
  if (buttonMatches) {
    // Фильтруем кнопки с текстом
    const buttonsWithText = buttonMatches.filter(button => {
      const textMatch = button.match(/>([^<]+)</);
      return textMatch && textMatch[1].trim().length > 0;
    });
    relevantElements.push(...buttonsWithText);
  }

  // Извлекаем самозакрывающиеся input кнопки
  const inputButtonMatches = html.match(/<input[^>]*type=["']?(?:button|submit)[^>]*>/gi);
  if (inputButtonMatches) {
    relevantElements.push(...inputButtonMatches);
  }

  // Извлекаем элементы с ролью кнопки
  const roleButtonMatches = html.match(/<[^>]*role=["']?button["']?[^>]*>[\s\S]*?<\/[^>]+>/gi);
  if (roleButtonMatches) {
    relevantElements.push(...roleButtonMatches);
  }

  // Извлекаем футер
  const footerMatch = html.match(/<footer[^>]*>[\s\S]*?<\/footer>/gi);
  if (footerMatch) {
    relevantElements.push(...footerMatch);
  }

  // Извлекаем элементы пагинации
  const paginationMatches = html.match(/<[^>]*class=["'][^"']*(?:pagination|pager|page-nav)[^"']*["'][^>]*>[\s\S]*?<\/[^>]+>/gi);
  if (paginationMatches) {
    relevantElements.push(...paginationMatches);
  }

  // Удаляем дубликаты и возвращаем
  const uniqueElements = [...new Set(relevantElements)];
  return uniqueElements.join('\n');
}

// Альтернативная функция извлечения с использованием Playwright для парсинга
async function extractRelevantHTMLWithPlaywright(page: Page): Promise<string> {
  const relevantElements = await page.evaluate(() => {
    const elements: string[] = [];

    // Функция для удаления медиа элементов из HTML строки
    function removeMediaFromElement(element: Element): string {
      const clone = element.cloneNode(true) as Element;

      // Удаляем все img, svg, canvas, video, audio, iframe, object, embed
      const mediaSelectors = ['img', 'svg', 'canvas', 'video', 'audio', 'iframe', 'object', 'embed', 'picture'];
      mediaSelectors.forEach(selector => {
        const mediaElements = clone.querySelectorAll(selector);
        mediaElements.forEach(el => el.remove());
      });

      return clone.outerHTML;
    }

    // Извлекаем хэдер
    const header = document.querySelector('header');
    if (header) {
      elements.push(removeMediaFromElement(header));
    }

    // Извлекаем навигацию
    const nav = document.querySelector('nav');
    if (nav) {
      elements.push(removeMediaFromElement(nav));
    }

    // Извлекаем все ссылки с текстом
    const links = document.querySelectorAll('a');
    links.forEach(link => {
      if (link.textContent?.trim()) {
        elements.push(removeMediaFromElement(link));
      }
    });

    // Извлекаем все кнопки с текстом
    const buttons = document.querySelectorAll('button');
    buttons.forEach(button => {
      if (button.textContent?.trim()) {
        elements.push(removeMediaFromElement(button));
      }
    });

    // Извлекаем input кнопки
    const inputButtons = document.querySelectorAll('input[type="button"], input[type="submit"]');
    inputButtons.forEach(input => {
      elements.push(input.outerHTML); // input не содержит вложенных элементов
    });

    // Извлекаем элементы с ролью кнопки
    const roleButtons = document.querySelectorAll('[role="button"]');
    roleButtons.forEach(element => {
      elements.push(removeMediaFromElement(element));
    });

    // Извлекаем элементы пагинации
    const paginationElements = document.querySelectorAll('[class*="pagination"], [class*="pager"], [class*="page-nav"]');
    paginationElements.forEach(element => {
      elements.push(removeMediaFromElement(element));
    });

    // Извлекаем футер
    const footer = document.querySelector('footer');
    if (footer) {
      elements.push(removeMediaFromElement(footer));
    }

    return elements;
  });

  // Удаляем дубликаты
  const uniqueElements = [...new Set(relevantElements)];
  return uniqueElements.join('\n');
}

// Функция для выполнения команды
async function executeCommand(page: Page, command: Command): Promise<void> {
  switch (command.type) {
    case 'click':
      if (command.selector) {
        try {
          await page.click(command.selector);
          await page.waitForLoadState('networkidle');
        } catch (error) {
          console.warn(`Failed to click element: ${command.selector}`, error);
        }
      }
      break;

    case 'scroll':
      if (command.selector === 'bottom') {
        await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      } else if (command.selector === 'top') {
        await page.evaluate(() => window.scrollTo(0, 0));
      } else if (command.selector) {
        try {
          await page.locator(command.selector).scrollIntoViewIfNeeded();
        } catch (error) {
          console.warn(`Failed to scroll to element: ${command.selector}`, error);
        }
      }
      await page.waitForTimeout(1000); // Ждем загрузки контента после скролла
      break;

    case 'links':
      // Для команды links ничего не выполняем, она используется только для извлечения
      break;

    case 'group':
      if (command.commands) {
        for (const subCommand of command.commands) {
          await executeCommand(page, subCommand);
        }
      }
      break;
  }
}

// Функция для сохранения данных в файл с использованием Bun.file
async function saveToFile(data: any, filename: string): Promise<void> {
  const file = Bun.file(filename);
  const jsonString = JSON.stringify(data, null, 2);

  await Bun.write(file, jsonString);
  console.log(`Data saved to ${filename}`);
}

// Функция для чтения файла с использованием Bun.file
async function readFromFile(filename: string): Promise<any> {
  const file = Bun.file(filename);

  if (await file.exists()) {
    const content = await file.text();
    return JSON.parse(content);
  }

  return null;
}

// Функция для сохранения промежуточных результатов
async function saveIntermediateResults(commands: Command[], iteration: number): Promise<void> {
  const intermediateFile = `intermediate_${iteration}_${OUTPUT_FILE}`;
  const data = {
    status: 'intermediate',
    commands,
    iteration,
    timestamp: new Date().toISOString()
  };

  await saveToFile(data, intermediateFile);
}

// Основная функция
async function main(): Promise<void> {
  let browser: Browser | null = null;
  let allCommands: Command[] = [];
  let recursionDepth = 0;

  try {
    // Проверяем, есть ли уже сохраненные результаты
    const existingData = await readFromFile(OUTPUT_FILE);
    if (existingData) {
      console.log(`Found existing results in ${OUTPUT_FILE}`);
      console.log('Delete the file if you want to start fresh');
      return;
    }

    // Запускаем браузер
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();

    // Переходим на целевую страницу
    await page.goto(TARGET_URL);
    await page.waitForLoadState('networkidle');

    while (recursionDepth < MAX_RECURSION_DEPTH) {
      console.log(`Iteration ${recursionDepth + 1}/${MAX_RECURSION_DEPTH}`);

      // Получаем релевантный HTML с помощью Playwright (уже очищенный от медиа)
      const relevantHTML = await extractRelevantHTMLWithPlaywright(page);

      // Сохраняем HTML для отладки
      const htmlFile = Bun.file(`debug_html_${recursionDepth + 1}.html`);
      await Bun.write(htmlFile, relevantHTML);

      // Отправляем запрос к AI (дополнительная очистка происходит в queryOllama)
      console.log('Querying AI model...');
      const aiResponse = await queryOllama(relevantHTML);

      // Добавляем команды к общему списку
      allCommands.push(...aiResponse.commands);

      // Сохраняем промежуточные результаты
      await saveIntermediateResults(allCommands, recursionDepth + 1);

      // Если статус finish, завершаем
      if (aiResponse.status === 'finish') {
        console.log('AI indicated finish status. Saving commands...');
        break;
      }

      // Выполняем команды
      for (const command of aiResponse.commands) {
        await executeCommand(page, command);
      }

      recursionDepth++;
    }

    if (recursionDepth >= MAX_RECURSION_DEPTH) {
      console.error(`Maximum recursion depth (${MAX_RECURSION_DEPTH}) reached!`);
      console.log('Saving commands collected so far...');
    }

    // Сохраняем финальные команды в файл
    const output = {
      status: 'finish',
      commands: allCommands,
      metadata: {
        url: TARGET_URL,
        iterations: recursionDepth,
        timestamp: new Date().toISOString(),
        model: OLLAMA_MODEL
      }
    };

    await saveToFile(output, OUTPUT_FILE);

    // Создаем также компактную версию без метаданных
    const compactOutput = {
      status: 'finish',
      commands: allCommands
    };

    await saveToFile(compactOutput, `compact_${OUTPUT_FILE}`);

  } catch (error) {
    console.error('Error during execution:', error);

    // Сохраняем команды даже при ошибке
    if (allCommands.length > 0) {
      const output = {
        status: 'error',
        commands: allCommands,
        error: error instanceof Error ? error.message : String(error),
        metadata: {
          url: TARGET_URL,
          iterations: recursionDepth,
          timestamp: new Date().toISOString(),
          model: OLLAMA_MODEL
        }
      };

      await saveToFile(output, `error_${OUTPUT_FILE}`);
    }
  } finally {
    if (browser) {
      await browser.close();
    }

    // Очищаем промежуточные файлы
    try {
      for (let i = 1; i <= recursionDepth; i++) {
        const intermediateFile = Bun.file(`intermediate_${i}_${OUTPUT_FILE}`);
        if (await intermediateFile.exists()) {
          // Удаляем файл, записав пустую строку
          await Bun.write(intermediateFile, '');
        }

        const debugFile = Bun.file(`debug_html_${i}.html`);
        if (await debugFile.exists()) {
          await Bun.write(debugFile, '');
        }
      }
    } catch (cleanupError) {
      console.warn('Failed to cleanup intermediate files:', cleanupError);
    }
  }
}

// Функция для создания резервной копии
async function createBackup(filename: string): Promise<void> {
  const file = Bun.file(filename);
  if (await file.exists()) {
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupFilename = `backup_${timestamp}_${filename}`;
    const backupFile = Bun.file(backupFilename);

    const content = await file.text();
    await Bun.write(backupFile, content);

    console.log(`Backup created: ${backupFilename}`);
  }
}

// Запускаем скрипт
if (import.meta.main) {
  // Создаем резервную копию существующего файла
  createBackup(OUTPUT_FILE).then(() => {
    return main();
  }).catch(console.error);
}
