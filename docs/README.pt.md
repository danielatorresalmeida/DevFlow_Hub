# DevFlow Hub — Português

Aplicação web para gerir projetos, tarefas, equipas e tempo de trabalho num único espaço.

[README principal (EN)](../README.md) · [Demonstração local](DEMO.md) · [Histórico de desenvolvimento](../LOG.md)

## Funcionalidades

- Autenticação JWT e dashboard.
- Gestão de projetos, tarefas, membros e permissões.
- Temporizador pessoal e registo do tempo.
- Persistência PostgreSQL.
- Na versão de desenvolvimento do espaço de trabalho (PR #61), os projetos e tarefas incluem uma área de documentos com pesquisa, notas, gestão conforme as permissões e consulta de metadados de anexos. A nova revisão inclui upload local até 10 MiB por ficheiro e download autenticado; a revisão seguinte inclui remoção autorizada, limpeza persistente após confirmação da transação e quotas. A revisão mais recente inclui reconciliação de objetos geridos antigos sem referência na base de dados, limites locais de pedidos e integração opcional com ClamAV. As transferências estão desativadas por defeito. A validação com o antivírus real, a recuperação de ficheiros temporários, limites no proxy e revisão para publicação continuam pendentes.

## Começar

Consultar as instruções de [instalação e execução](../README.md#quick-start), o [guia PostgreSQL](../database/README.md) e a [configuração do frontend](../frontend/README.md). A demonstração utiliza uma base local isolada e não deve ser publicada com as credenciais de exemplo.

## Documentação técnica

- [Arquitetura e controlo de acesso](architecture/project-access-control.md)
- [Matriz de permissões](architecture/project-access-permission-matrix.md)
- [Inventário de endpoints](architecture/project-access-endpoint-inventory.md)
- [Autorização de documentos](architecture/document-authorization.md)
- [Validação histórica da Fase 2](phase2-validation.md)

## Estado

Validação local de 30/11/2026: 292 testes backend (H2), 53 testes frontend, lint e build aprovados. A auditoria npm após a atualização do lockfile não reportou vulnerabilidades conhecidas. A validação PostgreSQL da revisão anterior, incluindo as mudanças de estado do Kanban, passou na execução 72 do GitHub Actions. A validação da nova interface documental e a integração dos PRs permanecem pendentes.

A entrega académica está preservada na tag `submission-2026-07-30`. A versão em desenvolvimento não corresponde ainda a uma instalação pública.

Autora: Daniela Torres Almeida
