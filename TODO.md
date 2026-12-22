# TODO List for the FinQAgent Harness Build Project

### Agents
- [x] Complete writing the Cache Matcher
- [x] Complete writing the Dissect
- [x] Complete writing the Labeler
- [x] Complete writing the Planner
- [x] Complete writing the Orchestrator
- [x] Complete writing the Executor
- [x] Complete writing the Curator

## Langgraph
- [x] Build the Harness graph pipeline
- [ ] Optimize tokoen usage accross the agents

## Tools
- [x] Write the sandbox code execution tools
- [x] Write the SQL tool
- [x] Write the websearch/web scrape tools
- [ ] Write the Ontology tool

## FastAPI Gateway
- [x] Plug harness graph into FastAPI with SSE streaming & HITL resume

## Frontend
- [x] Allow `@` text search for companies in the composer (e.g., typing `@apple` surfaces matching company names)
- [x] Send tagged metadata alongside the user query to the agent (UI shows `@APPLE INC. @FY2023Q2 @10k what was the gross income?`, agent receives `COMPANY: APPLE INC. FILING YEAR: 2023 Q2 FILING: 10k.`)
- [ ] Add more interactivity to the landing page (later)