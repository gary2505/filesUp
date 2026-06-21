Default agent model: GLM-5.2
Cheap massive codebase scan: DeepSeek V4 Pro
Hard final repair: Claude Opus 4.6 or GPT-5.5
Do not use Opus/GPT for repeated grep/read/log tasks

--
So Copilot base Opus is:

Model	Input	Output
Copilot base Opus 4.6	$1.50	$7.50
DeepSeek V4 Pro API	    $0.435	$0.87
GLM-5.2 API         	$1.40	$4.40
Claude Opus 4.6  API	$5.00	$25.00
GPT-5.5          API	$5.00	$30.00

Короткий вывод: по цене токенов DeepSeek V4 Pro сейчас разбивает всех.
Для coding-agent workload с большим input и меньшим output я бы считал 80% input / 20% output.

Model/API	                 In       Out 	 Cost	  Tokens 	  Tokens 
                            $/1M     $/1M    80/20     for $200
for Cursor Ultra “$400 usage”
DeepSeek V4 Pro 	        $0.435	$0.87	$0.522 / 1M	383M	766M
GLM-5.2	$1.40	            $4.40	$2.00 / 1M	        100M	200M
Copilot Opus extra credits	$3.00	$15.00	$5.40/1M	37M	    74M
Claude Opus 4.6 API     	$5.00	$25.00	$9.00 /1M	22M 	44M
GPT-5.5 API             	$5.00	$30.00	$10.00/1M	20M 	40M

Prices checked: DeepSeek V4 Pro official pricing is $0.435 input / $0.87 output per 1M; GLM-5.2 official Z.AI pricing is $1.4 / $4.4; GPT-5.5 official OpenAI pricing is $5 / $30; Claude Opus 4.6 pricing is $5 / $25.

## how decrease token usage

1. index you code. use codegraph
2. rtk  - output  token optimization
3. caveman install
4. manage the session 
/clear wipe context between unlelated task
/model 
/contex .  / mcp  See what is eating tokens
/compact  summarazing  at 50% AND KEEP GOING
/ PLAN WORK
/ Claude.md  <200 lines  it loads every turn