# Pudimcoin Wallet (PWA + API)

Carteira web e PWA **100% autocustodial** para a Pudimcoin, com frase de recuperação BIP39 (12 ou 24 palavras), criptografia local AES-256-GCM e backend leve em Node.js + Fastify + SQLite.

## Estrutura

- `packages/shared`: constantes da rede Pudimcoin, detecção de `OP_RETURN` (`PDM\0`) e schemas `zod` compartilhados.
- `apps/api`: API REST fina (`Fastify` + `helmet` + `cors` + `rate-limit`) e indexador incremental em SQLite conectado ao `pudimcoind`.
- `apps/web`: PWA instalável (`React` + `Vite` + `Tailwind` + `@scure/bip39`, `@scure/bip32`, `@scure/btc-signer`).

## Subir no servidor com 1 comando (Docker)

```bash
git clone https://github.com/pudimcoin/pudimcoin-wallet.git
cd pudimcoin-wallet
cp .env.example .env
# edite .env com PUDIM_RPC_USER, PUDIM_RPC_PASS e CORS_ORIGIN
docker compose up -d --build
```

O Nginx servirá o PWA na porta `WALLET_WEB_PORT` (padrão `8090`) e fará proxy de `/api/` para o backend interno (a porta RPC do `pudimcoind` nunca é exposta publicamente).

> Para instalar como PWA no celular/navegador em produção, coloque um proxy HTTPS (ex.: Caddy, Nginx ou Cloudflare) na frente da porta `8090`.

## Desenvolvimento local

```bash
npm install
npm run typecheck
npm run build
npm test
```

## Segurança

- As chaves privadas e a frase de recuperação **nunca** saem do aparelho do usuário.
- O cofre local no `IndexedDB` é criptografado com **AES-256-GCM** e chave derivada via **PBKDF2-SHA256 (600.000 iterações)**.
- UTXOs protegidos de ativos (`@handle` e NFTs), não confirmados ou imaturos são automaticamente excluídos da seleção de moedas ao enviar PUDIM.
