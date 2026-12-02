import {Button,Card,Image} from './ui';
import {Icon,type IconKind} from './icon';
export function CatalogueItem({title,subtitle,image,icon,featured=false,onClick}:{title:string;subtitle?:string;image?:string;icon?:IconKind;featured?:boolean;onClick:()=>void}){
 return <Card className={'catalogue-card'+(featured?' catalogue-featured':'')}><Button className="asset-row" onClick={onClick}>{image?<Image src={image} alt={title}/>:<span className="catalogue-icon"><Icon kind={icon??'agora'}/></span>}<span className="grow"><strong className="catalogue-title">{title}</strong>{subtitle&&<small className="catalogue-subtitle">{subtitle}</small>}</span><Icon kind="chevron"/></Button></Card>;
}
