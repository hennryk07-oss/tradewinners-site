import { createOver3Contract, Over3DigitEngines } from './only-up-only-down-engine';
describe('Over 3 trigger robot',()=>{
 it('builds one Digit Over 3 contract',()=>expect(createOver3Contract({market:'R_100',stake:2,duration:1})).toEqual({contract_type:'DIGITOVER',barrier:3,market:'R_100',stake:2,duration:1,duration_unit:'t'}));
 it('rejects invalid input',()=>{expect(()=>createOver3Contract({market:'',stake:2,duration:1})).toThrow();expect(()=>createOver3Contract({market:'R_10',stake:0,duration:1})).toThrow();expect(()=>createOver3Contract({market:'R_10',stake:1,duration:8})).toThrow();});
 it('recognizes only fresh 0 and 2 ticks as triggers and rejects duplicate epochs',()=>{const e=new Over3DigitEngines();expect(e.process({symbol:'R_10',quote:123.4,pip_size:2,epoch:1})?.targetMatched).toBe(true);expect(e.process({symbol:'R_10',quote:123.42,pip_size:2,epoch:2})?.targetMatched).toBe(true);expect(e.process({symbol:'R_10',quote:123.41,pip_size:2,epoch:3})?.targetMatched).toBe(false);expect(e.process({symbol:'R_10',quote:123.42,pip_size:2,epoch:3})).toBeNull();});
});
