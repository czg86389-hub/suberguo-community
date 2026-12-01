import csv
import html
import io
import json
import re
from pathlib import Path
from typing import Dict, Any, Optional

# Max characters to inject into prompt context to prevent exceeding token limits
MAX_EXTRACT_CHARS = 30000

def parse_html(file_bytes: bytes) -> Dict[str, Any]:
    """Parse and clean HTML web page content, stripping noise and extracting readable text."""
    try:
        raw_text = parse_txt_file(file_bytes)
        
        # 1. Extract title if present
        title_match = re.search(r'(?is)<title[^>]*>(.*?)</title>', raw_text)
        doc_title = title_match.group(1).strip() if title_match else ""
        if doc_title:
            doc_title = html.unescape(re.sub(r'<[^>]+>', '', doc_title)).strip()

        # 2. Extract meta description or keywords if present
        meta_desc_match = re.search(r'(?i)<meta[^>]*name=["\'](?:description|keywords)["\'][^>]*content=["\'](.*?)["\']', raw_text)
        meta_desc = html.unescape(meta_desc_match.group(1).strip()) if meta_desc_match else ""

        # 3. Strip script, style, noscript, svg, canvas, audio, video tags and head
        cleaned = re.sub(r'(?is)<!--.*?-->', '', raw_text)
        cleaned = re.sub(r'(?is)<(script|style|noscript|svg|canvas|audio|video)[^>]*>.*?</\1>', '', cleaned)
        cleaned = re.sub(r'(?is)<head[^>]*>.*?</head>', '', cleaned)

        # 4. Handle tables (table rows and cells)
        cleaned = re.sub(r'(?i)<td[^>]*>', ' | ', cleaned)
        cleaned = re.sub(r'(?i)<th[^>]*>', ' | ', cleaned)
        cleaned = re.sub(r'(?i)</tr>', ' |\n', cleaned)

        # 5. Convert line break and block tags to newlines
        cleaned = re.sub(r'(?i)<br\s*/?>', '\n', cleaned)
        cleaned = re.sub(r'(?i)</?(p|div|tr|li|h[1-6]|table|blockquote|section|article|header|footer|nav|aside)[^>]*>', '\n', cleaned)

        # 6. Remove all remaining tags
        cleaned = re.sub(r'<[^>]+>', ' ', cleaned)

        # 7. Unescape HTML entities (&nbsp;, &amp;, &quot;, &#39;, etc.)
        cleaned = html.unescape(cleaned)

        # 8. Clean up whitespace: trim each line and discard duplicate blank lines
        lines = []
        if doc_title:
            lines.append(f"【网页标题】: {doc_title}")
        if meta_desc:
            lines.append(f"【页面描述】: {meta_desc}")
        if doc_title or meta_desc:
            lines.append("------------------------------")

        for line in cleaned.splitlines():
            clean_l = " ".join(line.split())
            if clean_l:
                lines.append(clean_l)

        full_text = "\n".join(lines)

        return {
            "success": True,
            "text": full_text,
            "title": doc_title,
            "error": None
        }
    except Exception as e:
        return {
            "success": False,
            "text": "",
            "error": f"HTML网页解析失败: {str(e)}"
        }

def parse_txt_file(file_bytes: bytes) -> str:
    """Try common encodings to decode plain text."""
    encodings = ["utf-8-sig", "utf-8", "gb18030", "gbk", "big5", "latin1"]
    for enc in encodings:
        try:
            return file_bytes.decode(enc)
        except UnicodeDecodeError:
            continue
    return file_bytes.decode("utf-8", errors="replace")

def parse_pdf(file_path: Path) -> Dict[str, Any]:
    try:
        from pypdf import PdfReader
        reader = PdfReader(str(file_path))
        page_texts = []
        total_pages = len(reader.pages)
        for idx, page in enumerate(reader.pages):
            txt = page.extract_text() or ""
            if txt.strip():
                page_texts.append(f"--- [第 {idx + 1} 页] ---\n{txt.strip()}")
        full_text = "\n\n".join(page_texts)
        return {
            "success": True,
            "text": full_text,
            "page_count": total_pages,
            "error": None
        }
    except Exception as e:
        return {
            "success": False,
            "text": "",
            "page_count": 0,
            "error": f"PDF解析失败: {str(e)}"
        }

def parse_docx(file_path: Path) -> Dict[str, Any]:
    try:
        from docx import Document
        doc = Document(str(file_path))
        lines = []
        for p in doc.paragraphs:
            t = p.text.strip()
            if t:
                lines.append(t)
        # Extract tables
        for table in doc.tables:
            table_lines = []
            for row in table.rows:
                row_cells = [c.text.strip().replace("\n", " ") for c in row.cells]
                if any(row_cells):
                    table_lines.append("| " + " | ".join(row_cells) + " |")
            if table_lines:
                lines.append("\n" + "\n".join(table_lines) + "\n")
        full_text = "\n\n".join(lines)
        return {
            "success": True,
            "text": full_text,
            "error": None
        }
    except Exception as e:
        return {
            "success": False,
            "text": "",
            "error": f"Word文档解析失败: {str(e)}"
        }

def parse_xlsx(file_path: Path) -> Dict[str, Any]:
    try:
        import openpyxl
        wb = openpyxl.load_workbook(str(file_path), data_only=True, read_only=True)
        sheets_out = []
        for sheet_name in wb.sheetnames:
            ws = wb[sheet_name]
            sheet_lines = [f"### 工作表: {sheet_name}"]
            row_count = 0
            for row in ws.iter_rows(values_only=True):
                if row_count > 200:
                    sheet_lines.append("... [表格数据较多，已截取前 200 行] ...")
                    break
                row_cells = [str(cell).strip() if cell is not None else "" for cell in row]
                if any(row_cells):
                    sheet_lines.append("| " + " | ".join(row_cells) + " |")
                    row_count += 1
            if len(sheet_lines) > 1:
                sheets_out.append("\n".join(sheet_lines))
        full_text = "\n\n".join(sheets_out)
        return {
            "success": True,
            "text": full_text,
            "error": None
        }
    except Exception as e:
        return {
            "success": False,
            "text": "",
            "error": f"Excel表格解析失败: {str(e)}"
        }

def parse_csv(file_bytes: bytes) -> Dict[str, Any]:
    try:
        text = parse_txt_file(file_bytes)
        reader = csv.reader(io.StringIO(text))
        lines = []
        row_count = 0
        for row in reader:
            if row_count > 300:
                lines.append("... [CSV 数据较多，已截取前 300 行] ...")
                break
            if any(cell.strip() for cell in row):
                lines.append("| " + " | ".join(cell.strip() for cell in row) + " |")
                row_count += 1
        return {
            "success": True,
            "text": "\n".join(lines),
            "error": None
        }
    except Exception as e:
        return {
            "success": False,
            "text": "",
            "error": f"CSV解析失败: {str(e)}"
        }

def parse_document(file_path: Path, filename: str) -> Dict[str, Any]:
    """Parse text from uploaded document based on file extension."""
    ext = Path(filename).suffix.lower().lstrip(".")
    res = {
        "success": False,
        "file_type": ext,
        "char_count": 0,
        "text": "",
        "summary": "",
        "error": None
    }

    if not file_path.exists():
        res["error"] = "文件不存在"
        return res

    file_bytes = file_path.read_bytes()

    if ext == "pdf":
        doc_res = parse_pdf(file_path)
    elif ext in ("docx", "doc"):
        doc_res = parse_docx(file_path)
    elif ext in ("xlsx", "xls"):
        doc_res = parse_xlsx(file_path)
    elif ext in ("csv", "tsv"):
        doc_res = parse_csv(file_bytes)
    elif ext in ("html", "htm", "xhtml", "xml"):
        doc_res = parse_html(file_bytes)
    elif ext in ("txt", "text", "md", "markdown", "log", "yaml", "yml", "rtf"):
        text = parse_txt_file(file_bytes)
        doc_res = {"success": True, "text": text, "error": None}
    elif ext == "json":
        text = parse_txt_file(file_bytes)
        try:
            formatted = json.dumps(json.loads(text), ensure_ascii=False, indent=2)
            doc_res = {"success": True, "text": formatted, "error": None}
        except Exception:
            doc_res = {"success": True, "text": text, "error": None}
    elif ext in ("jpg", "jpeg", "png", "webp", "bmp", "gif"):
        doc_res = {
            "success": True,
            "text": f"[图片附件文件: {filename}，图片大小: {len(file_bytes)//1024} KB]",
            "error": None
        }
    else:
        try:
            text = parse_txt_file(file_bytes)
            doc_res = {"success": True, "text": text, "error": None}
        except Exception as e:
            doc_res = {"success": False, "text": "", "error": f"暂不支持的文件格式: {ext}"}

    if not doc_res["success"]:
        res["error"] = doc_res.get("error", "解析失败")
        return res

    extracted = doc_res.get("text", "").strip()
    truncated = False
    if len(extracted) > MAX_EXTRACT_CHARS:
        extracted = extracted[:MAX_EXTRACT_CHARS] + "\n\n[注：文档内容较长，系统已提取前 30,000 字符用于深度分析]"
        truncated = True

    res["success"] = True
    res["text"] = extracted
    res["char_count"] = len(extracted)
    res["truncated"] = truncated
    res["summary"] = f"已成功提取 {len(extracted):,} 字符内容" if extracted else "未能从文档中提取到文字内容"

    return res
