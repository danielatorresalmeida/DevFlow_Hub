# DevFlow Hub — Português

Aplicação web para gerir projetos, tarefas, equipas e tempo de trabalho num único espaço.

[README principal (EN)](../README.md) · [Demonstração local](DEMO.md) · [Histórico de desenvolvimento](../LOG.md)

## Funcionalidades

- Autenticação JWT e dashboard.
- Gestão de projetos, tarefas, membros e permissões.
- Temporizador pessoal e registo do tempo.
- Persistência PostgreSQL.
- Gestão de documentos e consulta autorizada de metadados de anexos pela API na versão em desenvolvimento. A interface documental e o upload/download ainda não estão implementados.

## Começar

Consultar as instruções de [instalação e execução](../README.md#quick-start), o [guia PostgreSQL](../database/README.md) e a [configuração do frontend](../frontend/README.md). A demonstração utiliza uma base local isolada e não deve ser publicada com as credenciais de exemplo.

## Documentação técnica

- [Arquitetura e controlo de acesso](architecture/project-access-control.md)
- [Matriz de permissões](architecture/project-access-permission-matrix.md)
- [Inventário de endpoints](architecture/project-access-endpoint-inventory.md)
- [Autorização de documentos](architecture/document-authorization.md)
- [Validação histórica da Fase 2](phase2-validation.md)

## Estado

Validação local de 30/11/2026: 292 testes backend (H2), 53 testes frontend, lint e build aprovados. A auditoria npm após a atualização do lockfile não reportou vulnerabilidades conhecidas. A integração dos PRs e a validação PostgreSQL da nova revisão permanecem pendentes.

A entrega académica está preservada na tag `submission-2026-07-30`. A versão em desenvolvimento não corresponde ainda a uma instalação pública.

Autora: Daniela Torres Almeida
