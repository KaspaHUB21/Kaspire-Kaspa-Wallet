import test from 'node:test';import assert from 'node:assert/strict';
import {createElement} from 'react';import {renderToStaticMarkup} from 'react-dom/server';
import {CoreReview} from '../src/components/operation-review';
import {SellerNftTraits} from '../src/components/seller-nft-traits';
const review={action:'buy',name:'bottlenec.k',priceSompi:'25000000000',sellerNetSompi:'24475000000',marketplaceFeeSompi:'525000000',saleReserveSompi:'100000000',deedBondSompi:'100000000',feeSompi:'4901400',changeSompi:'4586121072018',sender:'kaspa:signer',seller:'kaspa:seller',feeAddress:'kaspa:fee',covenantId:'a'.repeat(64),mass:12345,reviewHash:'b'.repeat(64),transactionJson:'{"version":1}'};
for(const action of ['list','buy','cancel'])test('dotK '+action+' review exposes the complete Android financial breakdown before raw JSON',()=>{
 const html=renderToStaticMarkup(createElement(CoreReview,{review:{...review,action}})),visible=html.split('<details')[0];
 for(const text of ['Gross sale price','250 KAS','Seller proceeds on purchase','244.75 KAS','Marketplace fee on purchase (2.1%)','5.25 KAS','Sale reserve (returned to seller)','Existing name bond (stays with name)','Network fee for this transaction','0.049014 KAS','Your KAS change','45,861.21072018 KAS','Signing account','kaspa:seller','Fee recipient','kaspa:fee','Sale covenant ID','Effective mass','Native review hash','The sale reserve is not a fee'])assert(visible.includes(text),text);
 assert(html.includes('Raw transaction JSON (unsigned)'));assert(!html.includes('bottlenec.k.k'));
});
test('dotK review never guesses missing amounts and preserves exact zero',()=>{
 const html=renderToStaticMarkup(createElement(CoreReview,{review:{...review,feeSompi:undefined,changeSompi:0}}));assert(html.includes('Unavailable'));assert(html.includes('0 KAS'));
 const unsafe=renderToStaticMarkup(createElement(CoreReview,{review:{...review,feeSompi:Number.MAX_SAFE_INTEGER+1}}));assert(unsafe.includes('Unavailable'));
});
test('seller and NFT traits are collapsed, safely escaped and retain rarity percentages',()=>{
 const html=renderToStaticMarkup(createElement(SellerNftTraits,{row:{seller:'kaspa:fixture',traits:{Background:'Blue',Skin:'Pink Duck','<script>':'<img src=x>'},traitRarity:{Background:0,Skin:2.1}}}));
 assert(html.includes('<summary>Seller &amp; NFT traits</summary>'));assert(!html.includes(' open='));for(const text of ['Seller wallet','kaspa:fixture','Copy seller address','Blue · 0%','Pink Duck · 2.1%','&lt;script&gt;','&lt;img src=x&gt;'])assert(html.includes(text),text);assert(!html.includes('<img src=x>'));
});
test('NFT metadata unavailable does not invent traits or seller identity',()=>{
 const html=renderToStaticMarkup(createElement(SellerNftTraits,{row:{traits:null,traitRarity:{Background:1}}}));assert(html.includes('Unavailable'));assert(html.includes('No trait data available.'));assert(!html.includes('Copy seller address'));
});
