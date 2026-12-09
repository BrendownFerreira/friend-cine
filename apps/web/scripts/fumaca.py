"""Fumaça da interface web contra o modo simulado.

Uso (da raiz do repositório): python apps/web/scripts/fumaca.py

Sobe `npm -w @friend-cine/web run dev:mock` na porta 5299. Começa como visitante: a tela do site leva ao login com o `next`;
o convite simulado (`/convite#convite-simulado`) cria a conta convidada, que vai ao Início sem o link "Administração".
Com essa conta percorre catálogo, título,
"Assistir junto", sala que chega com a janela de compartilhar aberta, vídeo tocando e uma mensagem no chat,
e depois assistir sozinho (vídeo tocando, posição gravada), a retomada ao recarregar, a posição no servidor simulado e "Abrir como sala". No fim volta à admin
(`?com-sessao`) e gera um convite em /admin/convites, com o link para copiar. Sai com código 1 em
erro de JS da página, passo que não acontece ou tempo esgotado. O servidor é sempre derrubado.
Requer: pip install playwright && playwright install chromium; mídia gerada com `npm run mock:media`.
"""
import subprocess
import sys
import time
import urllib.request

from playwright.sync_api import sync_playwright

PORTA = 5299
BASE = f"http://localhost:{PORTA}"
TIMEOUT_MS = 20_000


def subir_servidor():
    # shell=True: no Windows o npm é um .cmd
    return subprocess.Popen(
        f"npm -w @friend-cine/web run dev:mock -- --port {PORTA} --strictPort",
        shell=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )


def derrubar(proc):
    if sys.platform == "win32":
        subprocess.run(f"taskkill /F /T /PID {proc.pid}", shell=True, capture_output=True)
    else:
        proc.terminate()


def esperar_servidor(limite=60):
    fim = time.time() + limite
    while time.time() < fim:
        try:
            urllib.request.urlopen(BASE, timeout=2)
            return
        except Exception:
            time.sleep(0.5)
    raise RuntimeError("o servidor de desenvolvimento não respondeu a tempo")


def passo(texto):
    print(f"ok  {texto}")


def rodar():
    erros = []
    with sync_playwright() as p:
        nav = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
        ctx = nav.new_context(viewport={"width": 1280, "height": 800})
        pg = ctx.new_page()
        pg.set_default_timeout(TIMEOUT_MS)
        pg.on("pageerror", lambda e: erros.append(f"pageerror: {e}"))
        # o console repete o 404 sem URL; a resposta acima já o descreve
        pg.on("console", lambda m: m.type == "error" and "Failed to load resource" not in m.text and erros.append(f"console: {m.text}"))

        # sem API no modo simulado, o socket.io da sala recebe 404 e a sincronia local não depende dele
        pg.on("response", lambda r: r.status >= 400 and "/socket.io/" not in r.url and erros.append(f"http {r.status}: {r.url}"))

        # o simulado guarda convites e links no localStorage: cada rodada começa num contexto limpo, como este
        pg.goto(f"{BASE}/salas?sem-sessao")
        pg.wait_for_url("**/login?next=%2Fsalas%3Fsem-sessao")  # o next leva caminho e query
        passo("sem sessão vai ao login com o next")

        pg.goto(f"{BASE}/convite#convite-simulado")
        pg.get_by_label("E-mail").wait_for()
        pg.wait_for_function("document.querySelector('#email')?.value === 'convidado@exemplo.com'")
        assert pg.locator("header").count() == 0, "o cabeçalho do site apareceu na tela do convite"
        pg.get_by_label("Senha", exact=True).fill("senha-boa-123")
        pg.get_by_label("Repita a senha").fill("senha-boa-123")
        pg.get_by_role("button", name="Criar conta").click()
        pg.wait_for_url(BASE + "/")
        assert pg.get_by_role("link", name="Administração").count() == 0, "a conta convidada viu a Administração"
        passo("convite: registro e Início para quem só tem conta")

        pg.goto(BASE, wait_until="networkidle")
        cartao = pg.locator("a[href^='/titulo/']").filter(has_text="Rua das Acácias").first
        cartao.wait_for()
        passo("catálogo com cartões")

        cartao.click()
        pg.wait_for_url("**/titulo/**")
        pg.get_by_role("heading", level=1).wait_for()
        passo("página do título aberta")

        pg.get_by_role("button", name="Assistir junto").first.click()
        pg.get_by_role("dialog").wait_for()
        pg.get_by_role("button", name="Criar sala").click()
        pg.wait_for_url("**/sala/**")
        passo("sala criada")
        pg.get_by_role("dialog", name="Compartilhar a sala").get_by_role("button", name="Fechar").click()
        passo("janela de compartilhar aberta ao chegar")

        video = pg.locator("video").first
        video.wait_for()
        # o autoplay pode ficar bloqueado: um gesto do usuário libera, como na vida real
        pg.evaluate("document.querySelector('video').play().catch(() => {})")
        inicio = pg.evaluate("document.querySelector('video').currentTime")
        pg.wait_for_function(f"document.querySelector('video').currentTime > {inicio} + 0.5")
        passo("vídeo tocando (currentTime avança)")

        texto = f"olá da fumaça {int(time.time())}"
        pg.get_by_label("Mensagem do chat").fill(texto)
        pg.get_by_label("Mensagem do chat").press("Enter")
        pg.get_by_role("log").get_by_text(texto).wait_for()
        passo("mensagem aparece no chat")

        # assistir sozinho: o botão principal do título, a posição gravada e a retomada ao recarregar
        pg.goto(f"{BASE}/titulo/1")
        pg.get_by_role("link", name="Assistir", exact=True).click()
        pg.wait_for_url("**/assistir/**")
        pg.locator("video").first.wait_for()
        pg.evaluate("document.querySelector('video').play().catch(() => {})")
        pg.wait_for_function("document.querySelector('video').currentTime > 6")
        pg.evaluate("document.querySelector('video').pause()")
        passo("assistir sozinho: vídeo tocando e posição gravada")

        pg.reload()
        pg.get_by_text("Retomando de").wait_for()
        passo("retoma de onde parou")

        # a posição gravada sobe para a conta (o simulado a guarda por conta no localStorage)
        pg.wait_for_function("(localStorage.getItem('friend-cine:mock-progresso') || '').includes('\"position\"')")
        passo("a posição chegou ao servidor simulado")

        # abrir como sala a partir da tela de assistir: pausa, cria a sala na posição e chega com a janela de compartilhar
        pg.get_by_role("button", name="Abrir como sala").click()
        pg.get_by_role("button", name="Criar sala").click()
        pg.wait_for_url("**/sala/**")
        pg.get_by_role("dialog", name="Compartilhar a sala").wait_for()
        passo("abrir como sala")

        # o admin gera um convite: o link vem com o fragmento e há o botão para copiar
        pg.goto(f"{BASE}/admin/convites?com-sessao")
        pg.get_by_role("button", name="Convidar").click()
        pg.get_by_label("E-mail").fill("amiga@exemplo.com")
        pg.get_by_role("button", name="Criar convite").click()
        pg.get_by_role("button", name="Copiar convite").wait_for()
        assert "/convite#" in pg.locator("#link-gerado").input_value(), "o link do convite não tem o fragmento"
        passo("admin gera convite com o link para copiar")

        nav.close()
    if erros:
        raise RuntimeError("erros de JS na página:\n" + "\n".join(erros))


def main():
    proc = subir_servidor()
    try:
        esperar_servidor()
        rodar()
        print("FUMAÇA PASSOU")
        return 0
    except Exception as e:  # inclui timeouts do Playwright
        print(f"FUMAÇA FALHOU: {e}")
        return 1
    finally:
        derrubar(proc)


if __name__ == "__main__":
    sys.exit(main())
