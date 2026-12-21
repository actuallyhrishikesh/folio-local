# Folio Local

Read a PDF beside a local language model. Ask about a sentence, check a claim against the page, or hide the answer and practice recall. No account, API key, or separate embedding model is required.

**[Download the reader](https://github.com/actuallyhrishikesh/folio-local/releases/latest/download/folio-local.zip)** · [Get Ollama](https://ollama.com/download) · [Get Node.js](https://nodejs.org/)

## Start reading

1. Install Node.js 22.13 or newer and start the Ollama desktop app. On Linux you can run `ollama serve` if the service isn't running.
2. Unzip **folio-local.zip** from Releases. Open a terminal in the extracted folder and run `node server.js`.
3. Open [127.0.0.1:4177](http://127.0.0.1:4177) in a recent desktop browser. Keep the terminal open. Press Ctrl+C to stop the server.
4. Click the model button at the top. Choose an installed local GGUF chat model or download one. Reading and asking questions work offline once the model is on disk.

The release ZIP includes the PDF.js browser files. If you used **Code → Download ZIP** or cloned the source instead, install the dependency first.

```sh
git clone https://github.com/actuallyhrishikesh/folio-local.git
cd folio-local
npm ci --omit=optional --ignore-scripts
npm start
```

### Try the sample

The reader opens with a fictional three-page study. Ask **“How much cooler was the shaded route?”** The answer is 14 °C. Click the quote to jump to page 2. Try **“What country is Juniper Station in?”** The document never says.

- **Open PDF** or drop a file onto the reader. Use the arrows or enter a page number.
- Search the whole PDF or limit a question to the current page. A text selection takes priority over both. Click the selection chip to remove it.
- **Summarize page** becomes **Explain selection** when you highlight text.
- **Quiz me** asks a question about the current page or selection. Think of your answer, then reveal the source passage.
- Press Enter to ask or Shift+Enter for another line. Refreshing or opening a new PDF clears the conversation.

## Bring your own model

The starter is [Qwen2.5 3B](https://ollama.com/library/qwen2.5:3b), about 1.9 GB to download. Allow additional memory for inference and context. Choose an instruction-tuned model that supports structured responses in Ollama.

To use [Hugging Face](https://huggingface.co/docs/hub/ollama), paste a public, Ollama-compatible GGUF repository into the model dialog. An optional tag selects the quantization. For example, [Qwen's official repository](https://huggingface.co/Qwen/Qwen2.5-3B-Instruct-GGUF) offers this variant.

```text
hf.co/Qwen/Qwen2.5-3B-Instruct-GGUF:Q4_K_M
```

The download button passes only the model identifier and streaming option to Ollama. You can also run `ollama pull qwen2.5:3b` in a terminal and click **Refresh**. Downloads require internet access and may be several GB. Check the publisher and model license first. A repository containing only Safetensors will not work here.

## What stays local

PDF.js runs in the browser using local assets. The browser builds an in-memory keyword index. For each question it ranks overlapping page excerpts using BM25 and sends up to five excerpts, the question, and limited follow-up context to the local Node.js server. For a selection, only that passage is used. The server calls Ollama on 127.0.0.1:11434 and checks quoted text against the supplied page before showing a citation.

Folio Local has no analytics, database, or chat log. It binds to loopback and checks for locally installed GGUF chat models. Ollama and browser extensions are separate software with their own settings. For stricter isolation, [disable Ollama cloud features](https://docs.ollama.com/faq#how-do-i-disable-ollamas-cloud-features) and disconnect after setup. Keep the server on your own machine.

## Limits

- Quote matching checks the words and page. A real quote can still be irrelevant or misinterpreted. Verify important answers in the PDF.
- Keyword search can miss synonyms. Broad questions use limited excerpts and can miss details in long documents. The search terms and stop words work best in English.
- Scans need OCR first. The model receives extracted text only. Charts, complex layouts, and tables can lose information. Unlock password-protected files before opening.
- Page numbers use PDF order starting at 1. Printed labels may differ. Very large PDFs can take time and memory to index.
- Model output varies. If an answer has no matching quote, try selecting a smaller passage or changing the model.

## Development

Run `npm test` with Node.js after installing dependencies. Tests use local fixtures and a simulated download stream. They don't fetch weights. To check a live model, use the sample questions above.

The app and original sample are [MIT licensed](LICENSE). Release packages include unmodified [PDF.js](https://github.com/mozilla/pdf.js) browser assets and their license files under `node_modules/pdfjs-dist`. Model weights are distributed separately under their publishers' terms.
