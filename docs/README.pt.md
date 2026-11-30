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

## Planeamento de tarefas

A revisão mais recente do PR #61 inclui datas planeadas opcionais, vistas mensal e semanal, filtros por projeto e responsável, tarefas atrasadas e sem datas, criação de tarefas a partir do dia selecionado e prazos no Kanban. Reaplicar `database/devflow_hub.sql` antes de iniciar esta revisão numa base PostgreSQL existente.

## Aparência

Tema claro, escuro ou conforme o sistema, com preferência guardada no navegador. Disponível também antes de iniciar sessão.

## Idioma

Seleção de português de Portugal ou inglês britânico, guardada no navegador. Catálogo central de traduções e formatação localizada de datas. Os conteúdos do utilizador não são traduzidos e mensagens da API sem tradução mantêm o texto original. Revisão linguística e visual ainda necessária.

## Documentação técnica

- [Arquitetura e controlo de acesso](architecture/project-access-control.md)
- [Matriz de permissões](architecture/project-access-permission-matrix.md)
- [Inventário de endpoints](architecture/project-access-endpoint-inventory.md)
- [Autorização de documentos](architecture/document-authorization.md)
- [Validação histórica da Fase 2](phase2-validation.md)

## Estado

Validação confirmada de 30/11/2026: a [execução 191](https://github.com/danielatorresalmeida/DevFlow_Hub/actions/runs/46490028564), no commit `c004318`, aprovou 297 testes de backend, 86 testes de frontend (21 ficheiros), lint, build, integração PostgreSQL e Browser QA. Foram captados 22 ecrãs, sem problemas automatizados registados nem erros JavaScript. A auditoria npm não reportou vulnerabilidades conhecidas nessa execução. Estes resultados não certificam conformidade WCAG nem substituem uma auditoria de segurança. Alterações posteriores, revisão manual e integração dos PRs exigem validação própria.

A entrega académica está preservada na tag `submission-2026-07-30`. A versão em desenvolvimento não corresponde ainda a uma instalação pública.

Autora: Daniela Torres Almeida
