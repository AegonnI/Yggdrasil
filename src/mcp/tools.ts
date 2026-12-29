type Field = {type:'string';maxLength:number;minLength:number;enum?:string[];description?:string} |
  {type:'integer';minimum:number;maximum:number};
const str=(maxLength=256,description?:string):Field=>({type:'string',minLength:1,maxLength,description});
const choice=(...values:string[]):Field=>({...str(),type:'string',minLength:1,maxLength:256,enum:values});
const num=(maximum:number,minimum=0):Field=>({type:'integer',minimum,maximum});
const page={offset:num(10000000),limit:num(50,1)}, id=str(512), person={id}, date=str(128,'Дата по основной шкале, например ~1980, 1980..1982 или 1980-03-15');
const names={given:str(),family:str(),patronymic:str(),middle:str(),display:str(),birth:date,death:date,
  lifeStatus:choice('alive','dead','unknown'),sex:choice('male','female','other','unknown'),houseId:id};
function tool(name:string,description:string,properties:Record<string,Field>,required:string[]=[]) {
  return {name,description,inputSchema:{type:'object',properties,required,additionalProperties:false},
    annotations:{readOnlyHint:name!=='apply_plan',destructiveHint:name==='apply_plan',openWorldHint:false}};
}
export const reads=[
  tool('connect','Показать владельцу окно выбора одного локального .ygg. Вызвать по его просьбе один раз.',{}),
  tool('status','Режим, версия снимка на диске и количество людей.',{}),
  tool('search_people','ФИО, дополнительные имена, дом, любой порядок слов. По умолчанию 10 результатов.',{query:str(),...page},['query']),
  tool('person','Карточка без больших текстов и изображений.',person,['id']),
  tool('houses','Дома и их идентификаторы.',page),
  tool('relatives','Родители, дети, братья и сёстры, супруги, неопределённое происхождение.',{...person,...page},['id']),
  ...['ancestors','descendants'].map(name=>tool(name,'Прямые родительские связи. По умолчанию 2 поколения, без повтора людей.',{...person,depth:num(8,1),...page},['id'])),
  tool('biographies','Оглавление биографий. Без tabId основная биография в read_biography.',{...person,...page},['id']),
  tool('read_biography','Фрагмент текста. offset и limit в единицах UTF-16.',{...person,tabId:id,offset:num(10000000),limit:num(4000,1)},['id']),
  tool('events','Хронология, опционально по человеку. Даты по основной шкале.',{...person,...page}),
  tool('documents','Метаданные документов, опционально по человеку.',{...person,...page}),
  tool('document_text','Фрагмент расшифровки документа. Изображение и внешняя ссылка не загружаются.',{documentId:id,offset:num(10000000),limit:num(4000,1)},['documentId']),
  tool('review','Сигналы для проверки, не доказанные ошибки. Не исправляет данные.',{...person,...page})
];
const revision=str(64,'Текущая revision из ответа на чтение');
export const writes=[
  tool('plan_create_person','План новой карточки, допускается пустая.',{revision,...names},['revision']),
  tool('plan_update_person','Изменить только перечисленные поля одной карточки.',{revision,...person,...names},['revision','id']),
  tool('plan_link','Добавить прямую связь в свободную роль либо неопределённое происхождение. Не заменяет родителей.',{revision,parentId:id,childId:id,role:choice('primary','secondary','descent')},['revision','parentId','childId','role']),
  tool('plan_primary_parent','Сделать уже указанного второго родителя основным, сохранив обоих.',{revision,parentId:id,childId:id},['revision','parentId','childId']),
  tool('plan_marriage','Создать брак двух людей или уточнить даты по marriageId без замены партнёров.',{revision,firstId:id,secondId:id,marriageId:id,start:date,end:date},['revision','firstId','secondId']),
  tool('plan_biography','Обновить основной текст или вкладку по tabId. Для новой вкладки передать title без tabId.',{revision,...person,tabId:id,title:str(120),authorId:id,source:str(240),text:str(12000)},['revision','id','text']),
  tool('plan_event','Добавить событие или изменить существующее по eventId.',{revision,...person,eventId:id,title:str(200),date,description:str(2000)},['revision','id','title','date']),
  tool('plan_document','Обновить метаданные одного документа без изменения оригинала.',{revision,documentId:id,title:str(200),date,source:str(240),caption:str(4000)},['revision','documentId']),
  tool('apply_plan','После согласования запроса применить один план. Требуется отдельное подтверждение владельца в Windows.',{revision,planId:id},['revision','planId'])
];
export type Args=Record<string,string|number>;
export function argumentsFor(tool:ReturnType<typeof reads.at>,value:unknown):Args {
  if(!tool || !value || typeof value!=='object' || Array.isArray(value))throw Error('BAD_TOOL_OR_INPUT');
  const {properties,required}=tool.inputSchema;
  for(const key of required)if(!Object.hasOwn(value,key))throw Error('REQUIRED: '+key);
  for(const [key,v] of Object.entries(value)){
    if(!Object.hasOwn(properties,key))throw Error('UNKNOWN_FIELD');
    const f=properties[key]!;
    if(f.type==='integer' ? typeof v!=='number'||!Number.isInteger(v)||v<f.minimum||v>f.maximum :
      typeof v!=='string'||!v.trim()||v.length>f.maxLength||v.includes('\0')||(f.enum&&!f.enum.includes(v)))throw Error('INVALID: '+key);
  }
  return value as Args;
}
